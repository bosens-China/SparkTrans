import { z } from 'zod';
import { cacheKey, readCache, readCaches, writeCache, writeCaches } from '@/src/services/cache';
import { pairedProfile, readSettings, type Profile, type Settings } from '@/src/services/config';
import { recordUsage } from '@/src/services/usage';
import { LIMITS } from '@/src/shared/constants';
import type { StateSnapshotEvent, TranslationProgress, UsageSummary } from '@/src/shared/types';
import { inputBudget } from './budget';
import { translateBatch } from './model';
import { translationPrompt } from './prompt';
import { runTranslation } from './task-runner';

const unitSchema = z.object({ id: z.string(), text: z.string(), kind: z.enum(['text', 'code']) });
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
  meta: metaSchema,
});
type Input = z.infer<typeof startTaskSchema>;
type Task = {
  controller: AbortController;
  progress: TranslationProgress;
  generation: number;
  spec?: {
    input: Input;
    preference: string;
    key: string;
    unitKeys: Record<string, string>;
    usage: UsageSummary[];
    limits: { entries: number; bytes: number };
  };
};
const tasks = new Map<string, Task>();
const running = new Map<string, string>();
const active = (task?: Task) => task?.progress.status === 'pending' || task?.progress.status === 'running';

const terminalRetentionMs = 10 * 60 * 1000;

function expireTask(id: string, task: Task) {
  if (task.progress.status === 'completed' || task.progress.status === 'cancelled') delete task.spec;
  const generation = task.generation;
  setTimeout(() => {
    if (task.generation === generation && !active(task)) tasks.delete(id);
  }, terminalRetentionMs);
}

function rememberTask(id: string, task: Task) {
  tasks.set(id, task);
  if (!active(task)) expireTask(id, task);
}

function runTask(id: string, task: Task, profile: Profile, units: Input['units']): void {
  const spec = task.spec!;
  const { input, preference, key } = spec;
  const budget = inputBudget(profile, input.mode, preference);
  const previous = { ...task.progress.results };
  const generation = ++task.generation;
  task.controller = new AbortController();
  task.progress = { status: 'running', total: 0, completed: 0, results: previous, failed: [] };
  running.set(key, id);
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
      task.progress = {
        ...progress,
        status: progress.status === 'completed' ? 'running' : progress.status,
        results: { ...previous, ...progress.results },
      };
    },
    profile.maxConcurrency,
    profile.requestTimeout,
    input.mode,
    input.units,
  )
    .then(async (progress) => {
      if (task.generation !== generation) return;
      const results = { ...previous, ...progress.results };
      const meta = input.meta;
      const cacheItems: {
        key: string;
        mode: Input['mode'];
        results: Record<string, string>;
        usage?: UsageSummary[];
        domain?: string;
        url?: string;
        title?: string;
      }[] =
        input.mode === 'one_click'
          ? Object.entries(progress.results).map(([unitId, value]) => ({
              key: spec.unitKeys[unitId]!,
              mode: input.mode,
              results: { value },
              domain: meta?.domain,
            }))
          : [];
      if (progress.status === 'completed')
        cacheItems.push({ key, mode: input.mode, results, usage: spec.usage, ...meta });
      try {
        await writeCaches(cacheItems, spec.limits);
      } catch {
        if (progress.status === 'completed') progress.error = '翻译完成，但无法保存缓存。';
      }
      if (task.generation === generation) task.progress = { ...progress, results };
    })
    .catch(() => {
      if (task.generation === generation) {
        task.progress = {
          ...task.progress,
          status: 'failed',
          failed: units.filter((unit) => !(unit.id in task.progress.results)).map((unit) => unit.id),
          error: '翻译任务异常中断，请重试。',
        };
      }
    })
    .finally(() => {
      if (task.generation === generation) {
        if (running.get(key) === id) running.delete(key);
        expireTask(id, task);
      }
    });
}

export async function startTask(input: Input, suppliedSettings?: Settings): Promise<string> {
  const settings = suppliedSettings ?? (await readSettings());
  const profile = settings.profiles.find((entry) => entry.id === settings.activeProfileId);
  if (!profile) throw new Error('请先在设置中配置供应商模型。');
  if (new Set(input.units.map((unit) => unit.id)).size !== input.units.length) throw new Error('内容标识重复。');
  const preference = settings.translationPreference;
  inputBudget(profile, input.mode, preference);
  const prompt = translationPrompt(input.mode, preference);
  const normalized = input.units.map((unit) => ({ ...unit, text: unit.text.replace(/\r\n?/g, '\n') }));
  const key = await cacheKey(input.mode, normalized, prompt);
  const existing = running.get(key);
  if (existing && active(tasks.get(existing))) return existing;
  const cached = input.force ? undefined : await readCache(key, input.meta);
  const nowRunning = running.get(key);
  if (nowRunning && active(tasks.get(nowRunning))) return nowRunning;
  const id = crypto.randomUUID();
  if (cached) {
    await recordUsage(profile.model, 0, 0, false, true).catch(() => {});
    rememberTask(id, {
      controller: new AbortController(),
      generation: 0,
      progress: { status: 'completed', total: 0, completed: 0, results: cached.results, failed: [], fromCache: true },
    });
    return id;
  }
  const unitKeys: Record<string, string> = {};
  const results: Record<string, string> = {};
  if (input.mode === 'one_click') {
    await Promise.all(
      normalized.map(async (unit) => {
        unitKeys[unit.id] = await cacheKey(input.mode, { kind: unit.kind, text: unit.text }, prompt);
      }),
    );
    if (!input.force) {
      const entries = await readCaches(Object.values(unitKeys));
      for (const unit of input.units) {
        const value = entries.get(unitKeys[unit.id]!)?.results.value;
        if (value !== undefined) results[unit.id] = value;
      }
    }
  }
  if (Object.keys(results).length) await recordUsage(profile.model, 0, 0, false, true).catch(() => {});
  const latestCache = input.force ? undefined : await readCache(key, input.meta);
  const afterBlocks = running.get(key);
  if (afterBlocks && active(tasks.get(afterBlocks))) return afterBlocks;
  if (latestCache) {
    if (!Object.keys(results).length) await recordUsage(profile.model, 0, 0, false, true).catch(() => {});
    rememberTask(id, {
      controller: new AbortController(),
      generation: 0,
      progress: {
        status: 'completed',
        total: 0,
        completed: 0,
        results: latestCache.results,
        failed: [],
        fromCache: true,
      },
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
    spec: { input, preference, key, unitKeys, usage: [], limits },
  };
  const remaining = input.units.filter((unit) => !(unit.id in results));
  const requestProfile = remaining.length ? pairedProfile(profile, settings) : profile;
  tasks.set(id, task);
  if (!remaining.length) {
    try {
      await writeCache(key, input.mode, results, task.spec!.limits, input.meta);
    } catch {
      /* 缓存不可用时仍展示已有译文。 */
    }
    task.progress = { status: 'completed', total: 0, completed: 0, results, failed: [], fromCache: true };
    expireTask(id, task);
  } else {
    running.set(key, id);
    setTimeout(() => {
      if (task.controller.signal.aborted) {
        task.progress = { ...task.progress, status: 'cancelled' };
        if (running.get(key) === id) running.delete(key);
        expireTask(id, task);
        return;
      }
      runTask(id, task, requestProfile, remaining);
    }, 0);
  }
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
  if (!task || !active(task)) return false;
  task.controller.abort();
  return true;
}
