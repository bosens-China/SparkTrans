import { hasTranslationContent, JsonlTranslationStream, parseTranslations } from '@/src/dom/response';
import { LIMITS, TIMINGS } from '@/src/shared/constants';
import type { TaskDeltaEvent, TranslationMode, TranslationProgress, Unit } from '@/src/shared/types';
import { partitionUnits } from './chunks';
import { protectImmersiveBatch, restoreMarkdownImages } from './immersive-media';
import { TokenRateTracker } from './token-rate';

export type BatchTranslator = (
  units: Unit[],
  signal: AbortSignal,
  onText: (text: string, delta?: string) => void,
) => Promise<string>;

function failure(error: unknown): { retry: boolean; fatal: boolean; message: string } {
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return { retry: true, fatal: false, message: error.message };
  const status =
    typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;
  if (status === 401 || status === 403) return { retry: false, fatal: true, message: '鉴权失败，请检查 API Key。' };
  if (status === 400 || status === 404)
    return { retry: false, fatal: true, message: '请求配置无效，请检查接口地址和模型。' };
  if (
    status === 429 ||
    (status !== undefined && status >= 500) ||
    error instanceof TypeError ||
    (error instanceof Error && error.cause instanceof TypeError) ||
    (error instanceof Error && /timeout|timed out/i.test(error.name + error.message))
  ) {
    return {
      retry: true,
      fatal: false,
      message: status === 429 ? '请求过于频繁，请稍后重试。' : '请求超时或网络异常，请重试。',
    };
  }
  return { retry: false, fatal: false, message: '模型返回错误或翻译格式不正确。' };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export async function runTranslation(
  units: Unit[],
  maxLength: number,
  translate: BatchTranslator,
  signal: AbortSignal,
  update: (progress: TranslationProgress) => void,
  maxConcurrency: number = LIMITS.defaultMaxConcurrency,
  mode: TranslationMode = 'one_click',
  articleUnits = units,
  onDelta?: (delta: Omit<TaskDeltaEvent, 'type' | 'taskId'>) => void,
): Promise<TranslationProgress> {
  const { batches, oversized } = partitionUnits(units, maxLength, mode, articleUnits);
  const progress: TranslationProgress = {
    status: 'running',
    total: batches.length + oversized.length,
    completed: 0,
    results: {},
    streaming: {},
    failed: oversized.map((unit) => unit.id),
    oversized: oversized.map((unit) => unit.id),
  };

  const totalSourceChars = Math.max(
    1,
    units.reduce((sum, u) => sum + u.text.length, 0),
  );
  const batchSourceChars = batches.map((batch) =>
    Math.max(
      1,
      batch.reduce((sum, u) => sum + u.text.length, 0),
    ),
  );
  const completedBatchChars = new Set<number>();
  const streamingBatchChars = new Map<number, number>();
  const batchHighWater = new Map<number, number>();
  const uncacheable = new Set<string>();
  const rateTracker = new TokenRateTracker();
  let maxPercent = 0;

  const syncMetrics = (finalizing = false) => {
    if (finalizing) {
      delete progress.tokensPerSec;
    } else {
      const rate = rateTracker.rate();
      if (rate !== undefined) progress.tokensPerSec = rate;
      else delete progress.tokensPerSec;
    }
    if (mode === 'one_click') {
      progress.unitTotal = units.length;
      let estimatedUnits = 0;
      for (const count of batchHighWater.values()) estimatedUnits += count;
      progress.unitCompleted = Math.min(estimatedUnits, units.length);
      const rawPercent = units.length ? Math.round((progress.unitCompleted / units.length) * 100) : 0;
      const candidate = finalizing && progress.status === 'completed' ? 100 : Math.min(99, rawPercent);
      maxPercent = Math.max(maxPercent, candidate);
      progress.percent = maxPercent;
    } else {
      let estimated = 0;
      for (const idx of completedBatchChars) {
        estimated += batchSourceChars[idx] ?? 0;
      }
      for (const [idx, chars] of streamingBatchChars.entries()) {
        if (completedBatchChars.has(idx)) continue;
        const batchChars = batchSourceChars[idx] ?? 1;
        estimated += Math.min(0.95, chars / Math.max(1, batchChars * 0.7)) * batchChars;
      }
      const rawPercent = Math.round((estimated / totalSourceChars) * 100);
      const candidate = finalizing && progress.status === 'completed' ? 100 : Math.min(99, rawPercent);
      maxPercent = Math.max(maxPercent, candidate);
      progress.percent = maxPercent;
    }
  };

  const report = () =>
    update({
      ...progress,
      results: { ...progress.results },
      streaming: { ...progress.streaming },
      failed: [...progress.failed],
    });

  syncMetrics();
  report();
  let next = 0;
  let fatal = false;
  const worker = async () => {
    while (!signal.aborted && !fatal) {
      const batchIndex = next++;
      const batch = batches[batchIndex];
      if (!batch) break;
      const unitIndexInBatch = new Map(batch.map((unit, index) => [unit.id, index]));
      let finished = false;
      for (let attempt = 0; attempt < TIMINGS.maxRetryAttempts && !signal.aborted; attempt++) {
        const stream = mode === 'one_click' ? new JsonlTranslationStream(batch) : null;
        const protectedBatch = mode === 'immersive' ? protectImmersiveBatch(batch) : null;
        const batchToTranslate = protectedBatch?.units ?? batch;
        const protectedUrls = protectedBatch?.urls ?? [];
        let prevTextLen = 0;
        let lastImmersiveEmitAt = 0;
        for (const unit of batch) delete progress.streaming![unit.id];
        streamingBatchChars.delete(batchIndex);
        try {
          const rawResponse = await translate(batchToTranslate, signal, (text, delta) => {
            const chunkDelta = delta ?? text.slice(prevTextLen);
            prevTextLen = text.length;
            rateTracker.record(chunkDelta);
            if (mode === 'immersive') {
              const restored = protectedUrls.length ? restoreMarkdownImages(text, protectedUrls, true) : text;
              progress.streaming![batch[0]!.id] = restored;
              for (const unit of batch.slice(1)) progress.streaming![unit.id] = '';
              streamingBatchChars.set(batchIndex, restored.length);
              syncMetrics();
              report();
              const now = Date.now();
              const chunkHasNewline = chunkDelta.includes('\n');
              if (chunkHasNewline || now - lastImmersiveEmitAt >= TIMINGS.immersiveDeltaThrottleMs) {
                lastImmersiveEmitAt = now;
                const streamingDelta: Record<string, string> = { [batch[0]!.id]: restored };
                for (const unit of batch.slice(1)) streamingDelta[unit.id] = '';
                onDelta?.({
                  status: progress.status,
                  total: progress.total,
                  completed: progress.completed,
                  percent: progress.percent,
                  tokensPerSec: progress.tokensPerSec,
                  streaming: streamingDelta,
                });
              }
            } else {
              const matched = delta !== undefined ? stream!.pushDelta(delta) : stream!.pushCumulative(text);
              if (!matched.length) return;
              const streamingDelta: Record<string, string> = {};
              for (const item of matched) {
                progress.streaming![item.id] = item.translation;
                streamingDelta[item.id] = item.translation;
                const pos = (unitIndexInBatch.get(item.id) ?? 0) + 1;
                batchHighWater.set(batchIndex, Math.max(batchHighWater.get(batchIndex) ?? 0, pos));
              }
              syncMetrics();
              report();
              onDelta?.({
                status: progress.status,
                total: progress.total,
                completed: progress.completed,
                unitTotal: progress.unitTotal,
                unitCompleted: progress.unitCompleted,
                percent: progress.percent,
                tokensPerSec: progress.tokensPerSec,
                streaming: streamingDelta,
              });
            }
          });
          if (signal.aborted) break;
          const response =
            mode === 'immersive' && protectedUrls.length
              ? restoreMarkdownImages(rawResponse, protectedUrls, false)
              : rawResponse;
          const deltaResults: Record<string, string> = {};
          if (mode === 'immersive') {
            if (!response.trim()) {
              for (const unit of batch) uncacheable.add(unit.id);
            }
            const hasNextBatch = batch.at(-1)?.id !== articleUnits.at(-1)?.id;
            const normalized =
              hasNextBatch && response && !response.endsWith('\n\n')
                ? response.endsWith('\n')
                  ? `${response}\n`
                  : `${response}\n\n`
                : response;
            progress.results[batch[0]!.id] = normalized;
            deltaResults[batch[0]!.id] = normalized;
            for (const unit of batch.slice(1)) {
              progress.results[unit.id] = '';
              deltaResults[unit.id] = '';
            }
          } else {
            if (!hasTranslationContent(response)) {
              for (const unit of batch) uncacheable.add(unit.id);
            }
            for (const [id, value] of parseTranslations(response, batch)) {
              progress.results[id] = value;
              deltaResults[id] = value;
            }
          }
          completedBatchChars.add(batchIndex);
          batchHighWater.set(batchIndex, batch.length);
          streamingBatchChars.delete(batchIndex);
          for (const unit of batch) delete progress.streaming![unit.id];
          progress.completed++;
          finished = true;
          syncMetrics();
          report();
          onDelta?.({
            status: progress.status,
            total: progress.total,
            completed: progress.completed,
            unitTotal: progress.unitTotal,
            unitCompleted: progress.unitCompleted,
            percent: progress.percent,
            tokensPerSec: progress.tokensPerSec,
            results: deltaResults,
          });
          break;
        } catch (error) {
          if (signal.aborted) break;
          const info = failure(error);
          progress.error = info.message;
          if (info.fatal) fatal = true;
          if (!info.retry || attempt === TIMINGS.maxRetryAttempts - 1) break;
          await delay(TIMINGS.retryBaseDelayMs * 2 ** attempt, signal);
        }
      }
      if (!finished) {
        streamingBatchChars.delete(batchIndex);
        for (const unit of batch) delete progress.streaming![unit.id];
        const failedIds = signal.aborted ? [] : batch.map((unit) => unit.id);
        if (failedIds.length) progress.failed.push(...failedIds);
        syncMetrics();
        report();
        if (failedIds.length) {
          onDelta?.({
            status: progress.status,
            total: progress.total,
            completed: progress.completed,
            unitTotal: progress.unitTotal,
            unitCompleted: progress.unitCompleted,
            percent: progress.percent,
            failed: failedIds,
            error: progress.error,
          });
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(maxConcurrency, batches.length) }, worker));
  if (fatal) for (const batch of batches.slice(next)) progress.failed.push(...batch.map((unit) => unit.id));
  progress.status = signal.aborted
    ? 'cancelled'
    : fatal
      ? 'failed'
      : progress.failed.length
        ? 'partial_failed'
        : 'completed';
  if (progress.status === 'completed') delete progress.error;
  if (uncacheable.size > 0) progress.uncacheable = [...uncacheable];
  else delete progress.uncacheable;
  syncMetrics(true);
  report();
  return progress;
}
