import { describe, expect, it } from 'vitest';
import { partitionUnits } from '@/src/core/chunks';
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
});
