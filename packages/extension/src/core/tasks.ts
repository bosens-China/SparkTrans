import { z } from 'zod';
import { cacheKey, mergePageCache, readCache, writeCaches } from '@/src/services/cache';
import { pairedProfile, readSettings, type Profile, type Settings } from '@/src/services/config';
import { recordUsage } from '@/src/services/usage';
import { LIMITS } from '@/src/shared/constants';
import type {
  StateSnapshotEvent,
  TaskDeltaEvent,
  TaskPushEvent,
  TranslationProgress,
  UsageSummary,
} from '@/src/shared/types';
import { normalizePageCacheUrl } from '@/src/shared/urls';
import { inputBudget } from './budget';
import { translateBatch } from './model';
import { translationPrompt } from './prompt';
import { runTranslation } from './task-runner';

const unitSchema = z.object({
  id: z.string(),
  text: z.string(),
  kind: z.enum(['text', 'code']),
  html: z.string().optional(),
  grouped: z.boolean().optional(),
  path: z.array(z.number().int().nonnegative()).optional(),
  ancestors: z.array(z.string()).optional(),
});
const metaSchema = z
  .object({
    domain: z.string().optional(),
    url: z.string().optional(),
    title: z.string().optional(),
  })
  .optional();
export const startTaskSchema = z.object({
  type: z.literal('start-task'),
  mode: z.enum(['one_click', 'immersive']),
  units: z.array(unitSchema).min(1),
  force: z.boolean().default(false),
  preference: z.string().optional(),
  incremental: z.boolean().default(false),
  meta: metaSchema,
});
type Input = z.infer<typeof startTaskSchema>;
type Task = {
  controller: AbortController;
  progress: TranslationProgress;
  generation: number;
  saving?: boolean;
  spec?: {
    input: Input;
    preference: string;
    taskKey: string;
    pageCacheKey: string;
    meta?: { domain?: string; url?: string; title?: string };
    unitKeys: Record<string, string>;
    cachedUnitIds: Set<string>;
    uncacheable: Set<string>;
    usage: UsageSummary[];
    limits: { entries: number; bytes: number };
  };
};
const tasks = new Map<string, Task>();
const taskByKey = new Map<string, string>();
const active = (task?: Task) => task?.progress.status === 'pending' || task?.progress.status === 'running';
type TaskEventListener = (event: TaskPushEvent) => void;
const listeners = new Set<TaskEventListener>();

export function onTaskEvent(listener: TaskEventListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitTaskEvent(event: TaskPushEvent): void {
  for (const listener of listeners) listener(event);
}

function cloneProgress(progress: TranslationProgress): TranslationProgress {
  return {
    ...progress,
    results: { ...progress.results },
    ...(progress.streaming ? { streaming: { ...progress.streaming } } : {}),
    failed: [...progress.failed],
    ...(progress.oversized ? { oversized: [...progress.oversized] } : {}),
    ...(progress.uncacheable ? { uncacheable: [...progress.uncacheable] } : {}),
  };
}

const terminalRetentionMs = 10 * 60 * 1000;

function expireTask(id: string, task: Task) {
  const key = task.spec?.taskKey;
  if (task.progress.status === 'completed' || task.progress.status === 'cancelled') delete task.spec;
  const generation = task.generation;
  setTimeout(() => {
    if (task.generation !== generation || active(task)) return;
    tasks.delete(id);
    if (key && taskByKey.get(key) === id) taskByKey.delete(key);
  }, terminalRetentionMs);
}

function rememberTask(id: string, task: Task) {
  tasks.set(id, task);
  if (!active(task)) expireTask(id, task);
}

function runTask(id: string, task: Task, profile: Profile, units: Input['units']): void {
  const spec = task.spec!;
  const { input, preference, taskKey } = spec;
  const budget = inputBudget(profile, input.mode, preference);
  const previous = { ...task.progress.results };
  const generation = ++task.generation;
  const totalUnits = input.units.length;
  const previousCount = Object.keys(previous).length;
  let maxPercent = previousCount && totalUnits ? Math.min(99, Math.round((previousCount / totalUnits) * 100)) : 0;
  const withUnitMetrics = (progress: TranslationProgress, results: Record<string, string>): TranslationProgress => {
    if (input.mode !== 'one_click') {
      if (typeof progress.percent !== 'number') return { ...progress, results };
      const candidate = progress.status === 'completed' ? 100 : Math.min(99, progress.percent);
      maxPercent = Math.max(maxPercent, candidate);
      return { ...progress, percent: maxPercent, results };
    }
    const unitCompleted = Math.min(totalUnits, previousCount + (progress.unitCompleted ?? 0));
    const rawPercent = totalUnits ? Math.round((unitCompleted / totalUnits) * 100) : 0;
    const candidate = progress.status === 'completed' ? 100 : Math.min(99, rawPercent);
    maxPercent = Math.max(maxPercent, candidate);
    return {
      ...progress,
      unitTotal: totalUnits,
      unitCompleted,
      percent: maxPercent,
      results,
    };
  };
  task.controller = new AbortController();
  task.progress =
    input.mode === 'one_click'
      ? {
          status: 'running',
          total: 0,
          completed: 0,
          unitTotal: totalUnits,
          unitCompleted: previousCount,
          percent: totalUnits ? Math.min(99, Math.round((previousCount / totalUnits) * 100)) : 0,
          results: previous,
          failed: [],
        }
      : { status: 'running', total: 0, completed: 0, percent: 0, results: previous, failed: [] };
  taskByKey.set(taskKey, id);
  emitTaskEvent({ type: 'TASK_SNAPSHOT', taskId: id, snapshot: cloneProgress(task.progress) });
  void runTranslation(
    units,
    budget,
    (batch, signal, onText) =>
      translateBatch(profile, input.mode, preference, batch, signal, onText, (usage) => {
        spec.usage.push(usage);
      }),
    task.controller.signal,
    (progress) => {
      if (task.generation !== generation) return;
      const mergedResults = { ...previous, ...progress.results };
      const clamped: TranslationProgress = {
        ...progress,
        status: progress.status === 'completed' ? 'running' : progress.status,
      };
      task.progress = withUnitMetrics(clamped, mergedResults);
    },
    profile.maxConcurrency,
    input.mode,
    input.units,
    (delta) => {
      if (task.generation !== generation) return;
      emitTaskEvent({
        ...delta,
        type: 'TASK_DELTA',
        taskId: id,
        status: task.progress.status,
        percent: task.progress.percent,
        tokensPerSec: task.progress.tokensPerSec,
        unitTotal: task.progress.unitTotal,
        unitCompleted: task.progress.unitCompleted,
      } satisfies TaskDeltaEvent);
    },
  )
    .then(async (progress) => {
      if (task.generation !== generation) return;
      const results = { ...previous, ...progress.results };
      for (const unit of units) spec.uncacheable.delete(unit.id);
      for (const unitId of progress.uncacheable ?? []) spec.uncacheable.add(unitId);
      if (progress.status === 'completed') {
        task.saving = true;
        try {
          if (input.mode === 'one_click') {
            const updates: Record<string, string> = {};
            const deletes: string[] = [];
            for (const [unitId, unitHash] of Object.entries(spec.unitKeys)) {
              if (spec.uncacheable.has(unitId)) {
                deletes.push(unitHash);
              } else if (!spec.cachedUnitIds.has(unitId) && results[unitId] !== undefined) {
                updates[unitHash] = results[unitId]!;
              }
            }
            await mergePageCache(spec.pageCacheKey, updates, deletes, spec.limits, spec.meta, spec.usage);
          } else {
            const cacheItems =
              spec.uncacheable.size === 0
                ? [{ key: spec.pageCacheKey, mode: input.mode, results, usage: spec.usage, ...spec.meta }]
                : [];
            const invalidate = spec.uncacheable.size > 0 ? [spec.pageCacheKey] : [];
            await writeCaches(cacheItems, spec.limits, invalidate);
          }
        } catch {
          progress.error = '翻译完成，但无法保存缓存。';
        }
      }
      if (task.generation === generation) {
        task.progress = withUnitMetrics(progress, results);
        emitTaskEvent({ type: 'TASK_SNAPSHOT', taskId: id, snapshot: cloneProgress(task.progress) });
      }
    })
    .catch(() => {
      if (task.generation === generation) {
        task.progress = {
          ...task.progress,
          status: 'failed',
          failed: units.filter((unit) => !(unit.id in task.progress.results)).map((unit) => unit.id),
          error: '翻译任务异常中断，请重试。',
        };
        emitTaskEvent({ type: 'TASK_SNAPSHOT', taskId: id, snapshot: cloneProgress(task.progress) });
      }
    })
    .finally(() => {
      if (task.generation === generation) {
        if (taskByKey.get(taskKey) === id) taskByKey.delete(taskKey);
        expireTask(id, task);
      }
    });
}

export async function startTask(input: Input, suppliedSettings?: Settings): Promise<string> {
  const settings = suppliedSettings ?? (await readSettings());
  const profile = settings.profiles.find((entry) => entry.id === settings.activeProfileId);
  if (!profile) throw new Error('请先在设置中配置供应商模型。');
  if (new Set(input.units.map((unit) => unit.id)).size !== input.units.length) throw new Error('内容标识重复。');
  const preference = input.preference ?? settings.translationPreference;
  inputBudget(profile, input.mode, preference);
  const prompt = translationPrompt(input.mode, preference);
  const normalized = input.units.map(({ path: _path, ancestors, ...unit }) => ({
    ...unit,
    ...(input.mode === 'one_click' && ancestors?.some(Boolean) ? { ancestors: ancestors.filter(Boolean) } : {}),
    text: unit.text.replace(/\r\n?/g, '\n'),
  }));

  const normalizedUrl = input.mode === 'one_click' ? normalizePageCacheUrl(input.meta?.url) : undefined;
  const pageMeta = input.meta ? { ...input.meta, ...(normalizedUrl ? { url: normalizedUrl } : {}) } : undefined;
  const pageUrlBucket = normalizedUrl ?? '__no_url__';
  const taskKey =
    input.mode === 'one_click'
      ? await cacheKey('one_click', { pageUrl: pageUrlBucket, units: normalized }, prompt)
      : await cacheKey('immersive', normalized, prompt);
  const pageCacheKey =
    input.mode === 'one_click' ? await cacheKey('one_click', { pageUrl: pageUrlBucket }, prompt) : taskKey;

  const existing = taskByKey.get(taskKey);
  if (existing && active(tasks.get(existing))) return existing;
  const skipCache = input.force || (existing !== undefined && tasks.get(existing)?.progress.status === 'cancelled');

  const unitKeys: Record<string, string> = {};
  const results: Record<string, string> = {};
  const cachedUnitIds = new Set<string>();

  if (input.mode === 'immersive') {
    const cached = skipCache ? undefined : await readCache(pageCacheKey, pageMeta);
    const nowRunning = taskByKey.get(taskKey);
    if (nowRunning && active(tasks.get(nowRunning))) return nowRunning;
    if (cached) {
      const id = crypto.randomUUID();
      await recordUsage(profile.model, 0, 0, false, true).catch(() => {});
      rememberTask(id, {
        controller: new AbortController(),
        generation: 0,
        progress: { status: 'completed', total: 0, completed: 0, results: cached.results, failed: [], fromCache: true },
      });
      return id;
    }
  } else {
    await Promise.all(
      normalized.map(async (unit) => {
        unitKeys[unit.id] = await cacheKey(
          'one_click',
          { kind: unit.kind, text: unit.text, html: unit.html, ancestors: unit.ancestors },
          prompt,
        );
      }),
    );
    const pageCache = skipCache ? undefined : await readCache(pageCacheKey, pageMeta);
    const nowRunning = taskByKey.get(taskKey);
    if (nowRunning && active(tasks.get(nowRunning))) return nowRunning;
    if (pageCache) {
      for (const unit of input.units) {
        const value = pageCache.results[unitKeys[unit.id]!];
        if (value !== undefined) {
          results[unit.id] = value;
          cachedUnitIds.add(unit.id);
        }
      }
    }
  }

  const id = crypto.randomUUID();
  const remaining = input.units.filter((unit) => !(unit.id in results));
  if (!remaining.length) {
    await recordUsage(profile.model, 0, 0, false, true).catch(() => {});
    rememberTask(id, {
      controller: new AbortController(),
      generation: 0,
      progress: { status: 'completed', total: 0, completed: 0, results, failed: [], fromCache: true },
    });
    return id;
  }

  const limits = {
    entries: LIMITS.defaultCacheEntries,
    bytes: LIMITS.defaultCacheMegabytes * 1024 * 1024,
  };
  const task: Task = {
    controller: new AbortController(),
    generation: 0,
    progress: { status: 'pending', total: 0, completed: 0, results, failed: [] },
    spec: {
      input,
      preference,
      taskKey,
      pageCacheKey,
      meta: pageMeta,
      unitKeys,
      cachedUnitIds,
      uncacheable: new Set(),
      usage: [],
      limits,
    },
  };
  const requestProfile = pairedProfile(profile, settings);
  tasks.set(id, task);
  taskByKey.set(taskKey, id);
  setTimeout(() => {
    if (task.controller.signal.aborted) return;
    runTask(id, task, requestProfile, remaining);
  }, 0);
  if (cachedUnitIds.size) void recordUsage(profile.model, 0, 0, false, true).catch(() => {});
  return id;
}

export async function retryTask(id: string, suppliedSettings?: Settings): Promise<void> {
  const task = tasks.get(id);
  if (!task?.spec || !['partial_failed', 'failed'].includes(task.progress.status))
    throw new Error(task ? '当前任务没有可重试的内容。' : '任务已过期，请重新翻译。');
  const settings = suppliedSettings ?? (await readSettings());
  const profile = settings.profiles.find((entry) => entry.id === settings.activeProfileId);
  if (!profile) throw new Error('请先在设置中配置供应商模型。');
  const failed = new Set(task.progress.failed);
  const units = task.spec.input.units.filter((unit) => failed.has(unit.id));
  if (!units.length) throw new Error('当前任务没有可重试的内容。');
  if (!['partial_failed', 'failed'].includes(task.progress.status)) throw new Error('任务已在重试。');
  runTask(id, task, pairedProfile(profile, settings), units);
}

export function getTask(id: string): TranslationProgress | undefined {
  return tasks.get(id)?.progress;
}
export function getTaskEvent(id: string): StateSnapshotEvent | undefined {
  const progress = getTask(id);
  return progress ? { type: 'STATE_SNAPSHOT', snapshot: progress } : undefined;
}
export function cancelTask(id: string): boolean {
  const task = tasks.get(id);
  if (!task || !active(task) || task.saving) return false;
  task.generation++;
  task.controller.abort();
  task.progress = { status: 'cancelled', total: task.progress.total, completed: 0, results: {}, failed: [] };
  emitTaskEvent({ type: 'TASK_SNAPSHOT', taskId: id, snapshot: cloneProgress(task.progress) });
  expireTask(id, task);
  return true;
}
