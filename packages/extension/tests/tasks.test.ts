import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache } from '@/src/services/cache';

const config = vi.hoisted(() => ({
  preference: '翻译成中文',
  contextLength: 8192,
  failCode: false,
  translation: '译文',
  model: 'm',
  delay: 0,
  translated: [] as string[],
}));

vi.mock('@/src/services/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/src/services/config')>()),
  readSettings: vi.fn(async () => ({
    activeProfileId: 'p',
    translationPreference: config.preference,
    translateCodeBlocks: true,
    readerSettings: { fontSize: '16', width: '860', defaultTocOpen: true },
    profiles: [
      {
        id: 'p',
        name: 'test',
        baseUrl: 'http://localhost/v1',
        apiKey: '',
        model: config.model,
        provider: 'custom',
        contextLength: config.contextLength,
        temperature: 0.3,
        maxConcurrency: 3,
        requestTimeout: 60,
      },
    ],
  })),
}));

vi.mock('@/src/core/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/src/core/model')>()),
  translateBatch: vi.fn(
    async (_profile: unknown, mode: string, _preference: string, units: { id: string; kind: string }[]) => {
      config.translated.push(...units.map((unit) => unit.id));
      if (config.delay) await new Promise((resolve) => setTimeout(resolve, config.delay));
      if (config.failCode && units.some((u) => u.kind === 'code')) throw new Error('invalid response');
      if (mode === 'immersive') return config.translation;
      return units
        .map((unit) =>
          JSON.stringify({ id: unit.id, translation: unit.kind === 'code' ? '// 译文' : config.translation }),
        )
        .join('\n');
    },
  ),
}));

import { cancelTask, getTask, retryTask, startTask, startTaskSchema } from '@/src/core/tasks';

beforeEach(async () => {
  config.preference = '翻译成中文';
  config.contextLength = 8192;
  config.failCode = false;
  config.translation = '译文';
  config.model = 'm';
  config.delay = 0;
  config.translated = [];
  await clearCache();
});

describe('background tasks', () => {
  it('uses a completed cache for an identical request', async () => {
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'Hello', kind: 'text' }],
    });
    const first = await startTask(input);
    for (let i = 0; i < 50 && ['pending', 'running'].includes(getTask(first)?.status ?? ''); i++)
      await new Promise((resolve) => setTimeout(resolve, 1));
    expect(getTask(first)?.results['0']).toBe('译文');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await startTask(input);
    expect(getTask(second)?.status).toBe('completed');
    expect(getTask(second)?.fromCache).toBe(true);
    expect(getTask(second)?.results['0']).toBe('译文');
    config.preference = '保留技术术语';
    const third = await startTask(input);
    expect(getTask(third)?.fromCache).not.toBe(true);
    await vi.waitFor(() => expect(getTask(third)?.status).toBe('completed'));
  });

  it('expires terminal snapshots including cache hits after the retention period', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const input = startTaskSchema.parse({
        type: 'start-task',
        mode: 'immersive',
        units: [{ id: '0', text: 'TTL', kind: 'text' }],
      });
      const id = await startTask(input);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(getTask(id)?.status).toBe('completed'));
      const hit = await startTask(input);
      expect(getTask(hit)?.fromCache).toBe(true);
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(getTask(id)).toBeUndefined();
      expect(getTask(hit)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('can cancel a queued task before sending a model request', async () => {
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'queued', kind: 'text' }],
    });
    const id = await startTask(input);
    expect(getTask(id)?.status).toBe('pending');
    expect(cancelTask(id)).toBe(true);
    await vi.waitFor(() => expect(getTask(id)?.status).toBe('cancelled'));
    expect(config.translated).toEqual([]);
  });

  it('coalesces simultaneous requests for the same content and prompt', async () => {
    config.delay = 50;
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'immersive',
      units: [{ id: '0', text: 'same', kind: 'text' }],
    });
    const [first, second] = await Promise.all([startTask(input), startTask(input)]);
    expect(first).toBe(second);
    await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));
    expect(config.translated).toEqual(['0']);
  });

  it('ignores model changes for cache reuse and replaces the result after forced translation', async () => {
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'same page', kind: 'text' }],
    });
    const first = await startTask(input);
    await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));
    config.model = 'another-model';
    config.translated = [];
    const cached = await startTask(input);
    expect(getTask(cached)?.fromCache).toBe(true);
    expect(config.translated).toEqual([]);
    config.translation = '新版译文';
    const forced = await startTask({ ...input, force: true });
    await vi.waitFor(() => expect(getTask(forced)?.status).toBe('completed'));
    const latest = await startTask(input);
    expect(getTask(latest)?.results['0']).toBe('新版译文');
    expect(getTask(latest)?.fromCache).toBe(true);
    const otherMode = await startTask({ ...input, mode: 'immersive' });
    await vi.waitFor(() => expect(getTask(otherMode)?.status).toBe('completed'));
    expect(getTask(otherMode)?.fromCache).not.toBe(true);
  });

  it('reuses unchanged blocks when only part of the page changes', async () => {
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [
        { id: '0', text: 'Hello', kind: 'text' },
        { id: '1', text: 'World', kind: 'text' },
      ],
    });
    const id = await startTask(input);
    await vi.waitFor(() => expect(getTask(id)?.status).toBe('completed'));
    config.translated = [];
    const next = await startTask({ ...input, units: [input.units[0]!, { ...input.units[1]!, text: 'Changed' }] });
    await vi.waitFor(() => expect(getTask(next)?.status).toBe('completed'));
    expect(config.translated).toEqual(['1']);
    expect(getTask(next)?.results).toEqual({ '0': '译文', '1': '译文' });
  });

  it('only reuses a code unit when the language matches', async () => {
    for (const [id, lang, shouldTranslate] of [
      ['a', 'js', true],
      ['b', 'ts', true],
      ['c', 'js', false],
    ] as const) {
      config.translated = [];
      const task = await startTask({
        type: 'start-task',
        mode: 'one_click',
        force: false,
        units: [{ id, lang, text: '// Hello', kind: 'code' }],
      });
      await vi.waitFor(() => expect(getTask(task)?.status).toBe('completed'));
      expect(config.translated).toEqual(shouldTranslate ? [id] : []);
    }
  });

  it('retries failed batches and caches the complete combined result', async () => {
    config.failCode = true;
    config.contextLength = 1500;
    const longText = 'A'.repeat(120);
    const longCode = `// ${'B'.repeat(120)}`;
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [
        { id: '0', text: longText, kind: 'text' },
        { id: '1', text: longCode, kind: 'code' },
      ],
    });
    const id = await startTask(input);
    await vi.waitFor(() => expect(getTask(id)?.status).toBe('partial_failed'));
    expect(getTask(id)?.results).toEqual({ '0': '译文' });
    config.failCode = false;
    config.translated = [];
    await retryTask(id);
    await vi.waitFor(() => expect(getTask(id)?.status).toBe('completed'));
    expect(config.translated).toEqual(['1']);
    expect(getTask(id)?.results).toEqual({ '0': '译文', '1': '// 译文' });
    const cached = await startTask(input);
    expect(getTask(cached)?.fromCache).toBe(true);
    expect(getTask(cached)?.results).toEqual({ '0': '译文', '1': '// 译文' });
  });
});
