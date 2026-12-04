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
        return JSON.stringify({ id: batch[0]?.id, value: '你好' });
      },
      controller.signal,
      () => {},
      3,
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
        return batch.map((item) => JSON.stringify({ id: item.id, value: '译文' })).join('\n');
      },
      new AbortController().signal,
      () => {},
      3,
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
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const pending = runTranslation(
        [units[0]!],
        200,
        async () => {
          if (++attempts === 1) throw Object.assign(new Error('rate limited'), { status: 429 });
          return '{"id":"a","value":"你好"}';
        },
        new AbortController().signal,
        () => {},
        3,
        'one_click',
      );
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(attempts).toBe(2);
      expect(result.status).toBe('completed');
      expect(result.results).toEqual({ a: '你好' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('streams raw markdown directly in immersive mode', async () => {
    const many: Unit[] = [
      { id: '0', text: '# Title\n\n', kind: 'text' },
      { id: '1', text: 'Paragraph', kind: 'text' },
    ];
    const previews: string[] = [];
    const percents: number[] = [];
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
        if (typeof p.percent === 'number') percents.push(p.percent);
      },
      3,
      'immersive',
    );
    expect(translate).toHaveBeenCalledOnce();
    expect(previews).toContain('# 标题');
    expect(percents.some((val) => val > 0 && val <= 99)).toBe(true);
    expect(result.percent).toBe(100);
    expect(result.status).toBe('completed');
    expect(result.results).toEqual({ '0': '# 标题\n\n段落', '1': '' });
  });

  it('streams completed one_click JSONL lines and tracks unit progress percentages', async () => {
    const many: Unit[] = [
      { id: '0', text: 'First paragraph', kind: 'text' },
      { id: '1', text: 'Second paragraph', kind: 'text' },
    ];
    const snapshots: Array<{
      unitCompleted?: number;
      unitTotal?: number;
      percent?: number;
      streaming?: Record<string, string>;
    }> = [];
    const result = await runTranslation(
      many,
      500,
      async (_batch, _signal, onText) => {
        onText('{"id":"0","value":"第一段"}\n{"id":"1","value":"第');
        return '{"id":"0","value":"第一段"}\n{"id":"1","value":"第二段"}';
      },
      new AbortController().signal,
      (p) => {
        snapshots.push({
          unitCompleted: p.unitCompleted,
          unitTotal: p.unitTotal,
          percent: p.percent,
          streaming: p.streaming,
        });
      },
      3,
      'one_click',
    );
    expect(
      snapshots.some(
        (s) => s.streaming?.['0'] === '第一段' && s.unitCompleted === 1 && s.unitTotal === 2 && s.percent === 50,
      ),
    ).toBe(true);
    expect(result.unitCompleted).toBe(2);
    expect(result.unitTotal).toBe(2);
    expect(result.percent).toBe(100);
    expect(result.status).toBe('completed');
  });

  it('supports skip:true items in one_click streaming and preserves original text', async () => {
    const many: Unit[] = [
      { id: '0', text: '已是中文无需翻译', kind: 'text' },
      { id: '1', text: 'Second paragraph', kind: 'text' },
    ];
    const snapshots: Array<{ unitCompleted?: number; percent?: number; streaming?: Record<string, string> }> = [];
    const result = await runTranslation(
      many,
      500,
      async (_batch, _signal, onText) => {
        onText('{"id":"0","skip":true}');
        return '{"id":"0","skip":true}\n{"id":"1","value":"第二段"}';
      },
      new AbortController().signal,
      (p) => {
        snapshots.push({ unitCompleted: p.unitCompleted, percent: p.percent, streaming: p.streaming });
      },
      3,
      'one_click',
    );
    expect(
      snapshots.some((s) => s.streaming?.['0'] === '已是中文无需翻译' && s.unitCompleted === 1 && s.percent === 50),
    ).toBe(true);
    expect(result.results).toEqual({ '0': '已是中文无需翻译', '1': '第二段' });
    expect(result.percent).toBe(100);
    expect(result.status).toBe('completed');
  });

  it('emits incremental onDelta only when JsonlTranslationStream matches new complete lines', async () => {
    const many: Unit[] = [
      { id: '0', text: 'One', kind: 'text' },
      { id: '1', text: 'Two', kind: 'text' },
    ];
    const deltas: Array<{
      streaming?: Record<string, string>;
      results?: Record<string, string>;
      unitCompleted?: number;
    }> = [];
    const result = await runTranslation(
      many,
      500,
      async (_batch, _signal, onText) => {
        onText('{"id":"0","val', '{"id":"0","val');
        onText('{"id":"0","value":"一"}\n{"id":"1",', 'ue":"一"}\n{"id":"1",');
        onText('{"id":"0","value":"一"}\n{"id":"1","skip":true}', '"skip":true}');
        return '{"id":"0","value":"一"}\n{"id":"1","skip":true}';
      },
      new AbortController().signal,
      () => {},
      3,
      'one_click',
      many,
      (delta) => {
        deltas.push({
          streaming: delta.streaming,
          results: delta.results,
          unitCompleted: delta.unitCompleted,
        });
      },
    );
    expect(deltas).toEqual([
      { streaming: { '0': '一' }, results: undefined, unitCompleted: 1 },
      { streaming: { '1': 'Two' }, results: undefined, unitCompleted: 2 },
      { streaming: undefined, results: { '0': '一', '1': 'Two' }, unitCompleted: 2 },
    ]);
    expect(result.status).toBe('completed');
  });

  it('estimates sparse JSONL progress by unit cursor and never resets backwards across retries', async () => {
    const many: Unit[] = [
      { id: '0', text: 'Skip me', kind: 'text' },
      { id: '1', text: 'Translate me', kind: 'text' },
      { id: '2', text: 'Last item', kind: 'text' },
    ];
    let attempts = 0;
    const percents: number[] = [];
    const unitCompletedHistory: number[] = [];

    vi.useFakeTimers();
    try {
      const pending = runTranslation(
        many,
        500,
        async (_batch, _signal, onText) => {
          attempts++;
          if (attempts === 1) {
            // Sparse output skips id "0" and jumps directly to id "1" -> position 2/3 (67%), then fails with 429
            onText('{"id":"1","value":"翻译我"}\n', '{"id":"1","value":"翻译我"}\n');
            throw Object.assign(new Error('rate limited'), { status: 429 });
          }
          return '{"id":"1","value":"翻译我"}';
        },
        new AbortController().signal,
        (p) => {
          if (typeof p.percent === 'number') percents.push(p.percent);
          if (typeof p.unitCompleted === 'number') unitCompletedHistory.push(p.unitCompleted);
        },
        3,
        'one_click',
      );
      await vi.runAllTimersAsync();
      const result = await pending;

      expect(attempts).toBe(2);
      expect(unitCompletedHistory).toContain(2);
      expect(percents.length).toBeGreaterThan(1);
      for (let i = 1; i < percents.length; i++) {
        expect(percents[i]!).toBeGreaterThanOrEqual(percents[i - 1]!);
      }
      expect(result.status).toBe('completed');
      expect(result.percent).toBe(100);
      expect(result.results).toEqual({ '0': 'Skip me', '1': '翻译我', '2': 'Last item' });
    } finally {
      vi.useRealTimers();
    }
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

  it('marks blank batch responses as uncacheable', async () => {
    const result = await runTranslation(
      [units[0]!],
      200,
      async () => '   \n',
      new AbortController().signal,
      () => {},
      1,
      'one_click',
    );
    expect(result.status).toBe('completed');
    expect(result.results).toEqual({ a: 'Hello' });
    expect(result.uncacheable).toEqual(['a']);

    const nonBlank = await runTranslation(
      [units[0]!],
      200,
      async () => '{"id":"a","value":"你好"}',
      new AbortController().signal,
      () => {},
      1,
      'one_click',
    );
    expect(nonBlank.uncacheable).toBeUndefined();
  });
});
