import { renderBatchHtml } from '@/src/core/html';
import { describe, expect, it } from 'vitest';
import { partitionUnits } from '@/src/core/chunks';
import { markdownUnits } from '@/src/dom/markdown';
import type { Unit } from '@/src/shared/types';

describe('partitionUnits', () => {
  it('sends the entire article in a single batch when it fits within budget, including mixed text and code', () => {
    const units: Unit[] = [
      { id: '1', text: 'Hello', kind: 'text' },
      { id: '2', text: 'World', kind: 'text' },
      { id: '3', text: '// Hello', kind: 'code' },
    ];
    const result = partitionUnits(units, 500, 'one_click');
    expect(result.batches).toEqual([units]);
    expect(result.oversized).toEqual([]);
  });

  it('splits evenly across the fewest batches when exceeding budget', () => {
    const units: Unit[] = Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      text: 'x'.repeat(200),
      kind: 'text',
    }));
    const result = partitionUnits(units, 700, 'immersive');
    expect(result.batches).toHaveLength(2);
    expect(result.batches[0]).toHaveLength(3);
    expect(result.batches[1]).toHaveLength(3);
    expect(result.oversized).toEqual([]);
  });

  it('keeps immersive batches on either side of an oversized or previously translated paragraph separate', () => {
    const article: Unit[] = ['A', 'BBBB', 'C'].map((text, i) => ({ id: String(i), kind: 'text', text }));
    expect(partitionUnits(article, 3, 'immersive').batches).toEqual([[article[0]], [article[2]]]);
    expect(partitionUnits([article[0]!, article[2]!], 8, 'immersive', article).batches).toEqual([
      [article[0]],
      [article[2]],
    ]);
  });

  it('reports a single unit that cannot fit without splitting it', () => {
    const unit: Unit = { id: '1', text: 'a'.repeat(100), kind: 'text' };
    expect(partitionUnits([unit], 50, 'immersive')).toEqual({ batches: [], oversized: [unit] });
  });

  it('splits at top-level parent boundaries first without tearing fitting sibling sections apart', () => {
    const units: Unit[] = [
      { id: 's1-a', text: 'a'.repeat(30), kind: 'text', path: [0, 0] },
      { id: 's1-b', text: 'b'.repeat(30), kind: 'text', path: [0, 1] },
      { id: 's2-a', text: 'c'.repeat(30), kind: 'text', path: [1, 0] },
      { id: 's2-b', text: 'd'.repeat(30), kind: 'text', path: [1, 1] },
      { id: 's3-a', text: 'e'.repeat(30), kind: 'text', path: [2, 0] },
      { id: 's3-b', text: 'f'.repeat(30), kind: 'text', path: [2, 1] },
    ];
    const result = partitionUnits(units, 100, 'immersive');
    expect(result.batches.map((batch) => batch.map((u) => u.id))).toEqual([
      ['s1-a', 's1-b'],
      ['s2-a', 's2-b'],
      ['s3-a', 's3-b'],
    ]);
  });

  it('splits an oversized sibling recursively without borrowing its fragments into a fitting neighbor', () => {
    const units: Unit[] = [
      { id: 'r1', text: 'a'.repeat(70), kind: 'text', path: [0, 0] },
      { id: 'r3', text: 'b'.repeat(25), kind: 'text', path: [1, 0] },
      { id: 'r4', text: 'c'.repeat(85), kind: 'text', path: [1, 1] },
    ];
    const result = partitionUnits(units, 100, 'immersive');
    expect(result.batches.map((batch) => batch.map((u) => u.id))).toEqual([['r1'], ['r3'], ['r4']]);
  });

  it('packs flat sibling children under an oversized parent container cleanly', () => {
    const units: Unit[] = [
      { id: 'h2-1', text: 'a'.repeat(30), kind: 'text', path: [0, 0] },
      { id: 'p-1', text: 'b'.repeat(45), kind: 'text', path: [0, 1] },
      { id: 'p-2', text: 'c'.repeat(30), kind: 'text', path: [0, 2] },
      { id: 'h2-2', text: 'd'.repeat(30), kind: 'text', path: [0, 3] },
      { id: 'p-3', text: 'e'.repeat(30), kind: 'text', path: [0, 4] },
    ];
    const result = partitionUnits(units, 100, 'immersive');
    expect(result.batches.map((batch) => batch.map((u) => u.id))).toEqual([
      ['h2-1', 'p-1'],
      ['p-2', 'h2-2', 'p-3'],
    ]);
  });

  it('keeps markdown heading sections intact when splitting immersive content', () => {
    const md = [
      `## Section 1\n\n${'a'.repeat(40)}`,
      `## Section 2\n\n${'b'.repeat(40)}`,
      `## Section 3\n\n${'c'.repeat(40)}`,
    ].join('\n\n');
    const units = markdownUnits(md);
    const result = partitionUnits(units, 80, 'immersive');
    expect(result.batches).toHaveLength(3);
    expect(result.batches[0]!.map((u) => u.text.trim())).toEqual(['## Section 1', 'a'.repeat(40)]);
    expect(result.batches[1]!.map((u) => u.text.trim())).toEqual(['## Section 2', 'b'.repeat(40)]);
    expect(result.batches[2]!.map((u) => u.text.trim())).toEqual(['## Section 3', 'c'.repeat(40)]);
  });
  it('uses the exact rendered boundary for shared and distinct semantic parents', () => {
    const units: Unit[] = [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ].map((path, i) => ({
      id: String(i),
      text: 'x < y',
      kind: 'text',
      path: [0, ...path],
      ancestors: ['main', 'nav'],
    }));
    for (const slice of [units, units.slice(0, 2), units.slice(1, 3), units.slice(0, 1)]) {
      const exact = renderBatchHtml(slice).length;
      expect(partitionUnits(slice, exact).batches).toEqual([slice]);
      const split = partitionUnits(slice, exact - 1);
      expect(split.batches).not.toEqual([slice]);
      for (const batch of split.batches) expect(renderBatchHtml(batch).length).toBeLessThan(exact);
      expect([...split.batches.flat(), ...split.oversized]).toEqual(slice);
    }
  });
});
