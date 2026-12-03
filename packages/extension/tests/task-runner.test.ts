import { describe, expect, it, vi } from 'vitest';
import { runTranslation } from '@/src/core/task-runner';
import type { Unit } from '@/src/shared/types';

const units: Unit[] = [
  { id: 'a', text: 'Hello', kind: 'text' },
  { id: 'b', text: '// hello', kind: 'code' },
];

describe('runTranslation', () => {
  it('keeps successful results when another batch fails', async () => {
    const controller = new AbortController();
    const result = await runTranslation(
      units,
      35,
      async (batch) => {
        if (batch[0]?.kind === 'code') throw new Error('network');
        return JSON.stringify({ id: batch[0]?.id, translation: '你好' });
      },
      controller.signal,
      () => {},
      3,
      60,
      'one_click',
    );
    expect(result.status).toBe('partial_failed');
    expect(result.results).toEqual({ a: '你好' });
    expect(result.failed).toEqual(['b']);
  });

  it('limits parallel batches to maxConcurrency', async () => {
    const many: Unit[] = Array.from({ length: 8 }, (_, i) => ({ id: String(i), text: 'x'.repeat(30), kind: 'text' }));
    let active = 0;
    let peak = 0;
    const result = await runTranslation(
      many,
      80,
      async (batch) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return batch.map((item) => JSON.stringify({ id: item.id, translation: '译文' })).join('\n');
      },
      new AbortController().signal,
      () => {},
      3,
      60,
      'one_click',
    );
    expect(result.status).toBe('completed');
    expect(peak).toBe(3);
  });

  it('does not mark an aborted job complete', async () => {
    const controller = new AbortController();
    const result = await runTranslation(
      units,
      200,
      async () => {
        controller.abort();
        return '';
      },
      controller.signal,
      () => {},
    );
    expect(result.status).toBe('cancelled');
    expect(result.results).toEqual({});
  });

  it('retries temporary rate limits', async () => {
    let attempts = 0;
    const result = await runTranslation(
      [units[0]!],
      200,
      async () => {
        if (++attempts === 1) throw Object.assign(new Error('rate limited'), { status: 429 });
        return '{"id":"a","translation":"你好"}';
      },
      new AbortController().signal,
      () => {},
      3,
      60,
      'one_click',
    );
    expect(attempts).toBe(2);
    expect(result.status).toBe('completed');
    expect(result.results).toEqual({ a: '你好' });
  });

  it('streams raw markdown directly in immersive mode', async () => {
    const many: Unit[] = [
      { id: '0', text: '# Title\n\n', kind: 'text' },
      { id: '1', text: 'Paragraph', kind: 'text' },
    ];
    const previews: string[] = [];
    const translate = vi.fn(async (_batch: Unit[], _signal: AbortSignal, onText: (t: string) => void) => {
      onText('# 标题');
      return '# 标题\n\n段落';
    });
    const result = await runTranslation(
      many,
      500,
      translate,
      new AbortController().signal,
      (p) => {
        if (p.streaming?.['0']) previews.push(p.streaming['0']);
      },
      3,
      60,
      'immersive',
    );
    expect(translate).toHaveBeenCalledOnce();
    expect(previews).toContain('# 标题');
    expect(result.status).toBe('completed');
    expect(result.results).toEqual({ '0': '# 标题\n\n段落', '1': '' });
  });

  it('stops scheduling on an authentication error', async () => {
    let attempts = 0;
    const result = await runTranslation(
      units,
      35,
      async () => {
        attempts++;
        throw Object.assign(new Error('unauthorized'), { status: 401 });
      },
      new AbortController().signal,
      () => {},
      1,
    );
    expect(attempts).toBe(1);
    expect(result.status).toBe('failed');
    expect(result.failed).toEqual(['a', 'b']);
    expect(result.error).toContain('API Key');
  });
});
