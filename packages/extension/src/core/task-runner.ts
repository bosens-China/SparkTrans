import { parseTranslations } from '@/src/dom/response';
import { LIMITS, TIMINGS } from '@/src/shared/constants';
import type { TranslationMode, TranslationProgress, Unit } from '@/src/shared/types';
import { partitionUnits } from './chunks';

export type BatchTranslator = (units: Unit[], signal: AbortSignal, onText: (text: string) => void) => Promise<string>;

function failure(error: unknown): { retry: boolean; fatal: boolean; message: string } {
  if (error instanceof Error && error.message.includes('代码结构'))
    return { retry: false, fatal: false, message: '代码结构发生变化，已保留原文。' };
  if (error instanceof Error && error.message.includes('节点标记'))
    return { retry: false, fatal: false, message: '页面节点标记不完整，已保留原文。' };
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
  timeoutSeconds: number = LIMITS.defaultRequestTimeout,
  mode: TranslationMode = 'one_click',
  articleUnits = units,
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
  const report = () =>
    update({
      ...progress,
      results: { ...progress.results },
      streaming: { ...progress.streaming },
      failed: [...progress.failed],
    });
  report();
  let next = 0;
  let fatal = false;
  const worker = async () => {
    while (!signal.aborted && !fatal) {
      const batchIndex = next++;
      const batch = batches[batchIndex];
      if (!batch) break;
      let finished = false;
      for (let attempt = 0; attempt < TIMINGS.maxRetryAttempts && !signal.aborted; attempt++) {
        const timeout = AbortSignal.timeout(timeoutSeconds * 1000);
        try {
          const response = await translate(batch, AbortSignal.any([signal, timeout]), (text) => {
            for (const unit of batch) delete progress.streaming![unit.id];
            if (mode === 'immersive') {
              progress.streaming![batch[0]!.id] = text;
              for (const unit of batch.slice(1)) progress.streaming![unit.id] = '';
            }
            report();
          });
          if (signal.aborted) break;
          if (mode === 'immersive') {
            const hasNextBatch = batch.at(-1)?.id !== articleUnits.at(-1)?.id;
            const normalized =
              hasNextBatch && response && !response.endsWith('\n\n')
                ? response.endsWith('\n')
                  ? `${response}\n`
                  : `${response}\n\n`
                : response;
            progress.results[batch[0]!.id] = normalized;
            for (const unit of batch.slice(1)) progress.results[unit.id] = '';
          } else {
            for (const [id, value] of parseTranslations(response, batch)) progress.results[id] = value;
          }
          progress.completed++;
          finished = true;
          break;
        } catch (error) {
          if (signal.aborted) break;
          const info = timeout.aborted ? { retry: true, fatal: false, message: '请求超时，请重试。' } : failure(error);
          progress.error = info.message;
          if (info.fatal) fatal = true;
          if (!info.retry || attempt === TIMINGS.maxRetryAttempts - 1) break;
          await delay(TIMINGS.retryBaseDelayMs * 2 ** attempt, signal);
        }
      }
      for (const unit of batch) delete progress.streaming![unit.id];
      if (!finished && !signal.aborted) progress.failed.push(...batch.map((unit) => unit.id));
      report();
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
  report();
  return progress;
}
