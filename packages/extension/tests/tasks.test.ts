import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCache, listCaches } from '@/src/services/cache';

const config = vi.hoisted(() => ({
  preference: '翻译成中文',
  contextLength: 8192,
  failCode: false,
  blank: false,
  blankCode: false,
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
      if (config.blank || (config.blankCode && units.some((u) => u.kind === 'code'))) return '';
      if (mode === 'immersive') return config.translation;
      return units
        .map((unit) => JSON.stringify({ id: unit.id, value: unit.kind === 'code' ? '// 译文' : config.translation }))
        .join('\n');
    },
  ),
}));

import { cancelTask, getTask, onTaskEvent, retryTask, startTask, startTaskSchema } from '@/src/core/tasks';

beforeEach(async () => {
  config.preference = '翻译成中文';
  config.contextLength = 8192;
  config.failCode = false;
  config.blank = false;
  config.blankCode = false;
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

  it('discards completed batches on cancel and starts every batch again', async () => {
    config.contextLength = 1400;
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [
        { id: '0', text: 'A'.repeat(120), kind: 'text' },
        { id: '1', text: '// ' + 'B'.repeat(120), kind: 'code' },
      ],
    });
    const first = await startTask(input);
    const stop = onTaskEvent((event) => {
      if (event.taskId === first && event.type === 'TASK_DELTA' && event.results) cancelTask(first);
    });
    try {
      await vi.waitFor(() => expect(getTask(first)?.status).toBe('cancelled'));
    } finally {
      stop();
    }
    expect(await listCaches()).toHaveLength(0);
    config.translated = [];
    const second = await startTask(input);
    expect(second).not.toBe(first);
    await vi.waitFor(() => expect(getTask(second)?.status).toBe('completed'));
    expect(config.translated.sort()).toEqual(['0', '1']);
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

  it('does not cache blank LLM output in one_click or immersive mode', async () => {
    config.blank = true;
    const oneClick = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'Hello', kind: 'text' }],
    });
    const first = await startTask(oneClick);
    await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));
    expect(getTask(first)?.results).toEqual({ '0': 'Hello' });
    expect(await listCaches()).toHaveLength(0);

    config.translated = [];
    const second = await startTask(oneClick);
    await vi.waitFor(() => expect(getTask(second)?.status).toBe('completed'));
    expect(getTask(second)?.fromCache).not.toBe(true);
    expect(config.translated).toEqual(['0']);

    const immersive = startTaskSchema.parse({
      type: 'start-task',
      mode: 'immersive',
      units: [{ id: '0', text: 'Hello', kind: 'text' }],
    });
    config.blank = false;
    const primed = await startTask(immersive);
    await vi.waitFor(() => expect(getTask(primed)?.status).toBe('completed'));
    config.blank = true;
    const third = await startTask({ ...immersive, force: true });
    await vi.waitFor(() => expect(getTask(third)?.status).toBe('completed'));
    expect(getTask(third)?.results).toEqual({ '0': '' });
    expect(await listCaches()).toHaveLength(0);
  });

  it('invalidates the old page and blank units while keeping fresh translations after a forced run', async () => {
    config.contextLength = 1400;
    const input = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [
        { id: '0', text: 'A'.repeat(120), kind: 'text' },
        { id: '1', text: '// ' + 'B'.repeat(120), kind: 'code' },
      ],
    });
    const first = await startTask(input);
    await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));
    config.translation = '新译文';
    config.blankCode = true;
    const forced = await startTask({ ...input, force: true });
    await vi.waitFor(() => expect(getTask(forced)?.status).toBe('completed'));
    expect(getTask(forced)?.results['0']).toBe('新译文');
    expect(getTask(forced)?.results['1']).toBe('// ' + 'B'.repeat(120));

    config.blankCode = false;
    config.translated = [];
    const second = await startTask(input);
    await vi.waitFor(() => expect(getTask(second)?.status).toBe('completed'));
    expect(getTask(second)?.fromCache).not.toBe(true);
    expect(config.translated).toEqual(['1']);
    expect(getTask(second)?.results['0']).toBe('新译文');
    expect(getTask(second)?.results['1']).toBe('// 译文');
  });

  it('retries failed batches and caches the complete combined result', async () => {
    config.failCode = true;
    config.contextLength = 1400;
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

  it('stores one_click translations per normalized page URL, merges dynamic updates, and preserves hidden FAQ cache on forced retranslate', async () => {
    const initial = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'Article body', kind: 'text' }],
      meta: { domain: 'docs.dev', url: 'https://docs.dev/guide#安装', title: 'Guide' },
    });
    const t1 = await startTask(initial);
    await vi.waitFor(() => expect(getTask(t1)?.status).toBe('completed'));

    // Dynamic FAQ on same page (even with different anchor hash) merges into the SAME 1 page record
    const faq = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      incremental: true,
      units: [{ id: 'inc-1-0', text: 'Hidden FAQ answer', kind: 'text' }],
      meta: { domain: 'docs.dev', url: 'https://docs.dev/guide#配置', title: 'Guide' },
    });
    const t2 = await startTask(faq);
    await vi.waitFor(() => expect(getTask(t2)?.status).toBe('completed'));
    expect(await listCaches()).toHaveLength(1);

    // Hash routes stay isolated as distinct page caches
    const hashRoute = startTaskSchema.parse({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'Orders list', kind: 'text' }],
      meta: { domain: 'app.dev', url: 'https://app.dev/#/orders', title: 'Orders' },
    });
    const t3 = await startTask(hashRoute);
    await vi.waitFor(() => expect(getTask(t3)?.status).toBe('completed'));
    expect(await listCaches()).toHaveLength(2);

    // Force retranslate visible body only: updates body, keeps unexpanded FAQ cached!
    config.translation = '新版正文';
    config.translated = [];
    const forced = await startTask({ ...initial, force: true });
    await vi.waitFor(() => expect(getTask(forced)?.status).toBe('completed'));
    expect(config.translated).toEqual(['0']);

    config.translated = [];
    const faqAfterForce = await startTask(faq);
    expect(getTask(faqAfterForce)?.fromCache).toBe(true);
    expect(getTask(faqAfterForce)?.results['inc-1-0']).toBe('译文');
    expect(config.translated).toEqual([]);
  });

  it('respects explicit session-locked preference over updated settings', async () => {
    const first = await startTask(
      startTaskSchema.parse({
        type: 'start-task',
        mode: 'one_click',
        preference: '锁定中文',
        units: [{ id: '0', text: 'Hello', kind: 'text' }],
        meta: { domain: 'docs.dev', url: 'https://docs.dev/lock' },
      }),
    );
    await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));

    // User changes global settings preference, but same-page follow-up passes locked preference
    config.preference = '改成日文';
    config.translated = [];
    const hit = await startTask(
      startTaskSchema.parse({
        type: 'start-task',
        mode: 'one_click',
        preference: '锁定中文',
        incremental: true,
        units: [{ id: '0', text: 'Hello', kind: 'text' }],
        meta: { domain: 'docs.dev', url: 'https://docs.dev/lock' },
      }),
    );
    expect(getTask(hit)?.fromCache).toBe(true);
    expect(config.translated).toEqual([]);
  });
  it('reuses moved paragraphs but isolates semantic contexts in active tasks and cache', async () => {
    const request = (path: number[], ancestors: string[]) =>
      startTaskSchema.parse({
        type: 'start-task',
        mode: 'one_click',
        units: [{ id: '0', kind: 'text', text: 'Home', html: '<p id="0">Home</p>', path, ancestors }],
        meta: { url: 'https://docs.dev/article' },
      });
    config.delay = 5;
    const nav = await startTask(request([0, 0], ['nav']));
    const article = await startTask(request([1, 0], ['article']));
    expect(article).not.toBe(nav);
    await vi.waitFor(() =>
      expect([getTask(nav)?.status, getTask(article)?.status]).toEqual(['completed', 'completed']),
    );
    expect(config.translated).toHaveLength(2);
    const moved = await startTask(request([3, 1, 0], ['', 'nav']));
    expect(getTask(moved)?.fromCache).toBe(true);
    const changed = await startTask(request([3, 1, 0], ['nav', 'article']));
    await vi.waitFor(() => expect(getTask(changed)?.status).toBe('completed'));
    expect(config.translated).toHaveLength(3);
    expect(Object.keys((await listCaches())[0]!.results)).toHaveLength(3);
  });
});
