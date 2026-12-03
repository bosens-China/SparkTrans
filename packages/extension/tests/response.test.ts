import { describe, expect, it } from 'vitest';
import { parseTranslations } from '@/src/dom/response';
import type { Unit } from '@/src/shared/types';

const units: Unit[] = [
  { id: '1', text: 'a', kind: 'text' },
  { id: '2', text: 'b', kind: 'text' },
];
describe('parseTranslations', () => {
  it('matches by id even when results are out of order', () => {
    expect(parseTranslations('{"id":"2","translation":"乙"}\n{"id":"1","translation":"甲"}', units)).toEqual(
      new Map([
        ['2', '乙'],
        ['1', '甲'],
      ]),
    );
  });

  it('rejects duplicate, missing, or unknown ids instead of filling the wrong node', () => {
    expect(() => parseTranslations('{"id":"1","translation":"甲"}\n{"id":"1","translation":"乙"}', units)).toThrow();
    expect(() => parseTranslations('{"id":"1","translation":"甲"}', units)).toThrow();
    expect(() => parseTranslations('{"id":"3","translation":"甲"}', units)).toThrow();
  });

  it('rejects missing page markers and changes to executable code', () => {
    const marked: Unit[] = [{ id: 'x', text: '⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧', kind: 'text' }];
    expect(() => parseTranslations('{"id":"x","translation":"你好世界"}', marked)).toThrow('标记');
    const code: Unit[] = [{ id: 'x', text: 'const name = "Ada";', kind: 'code' }];
    expect(() => parseTranslations(JSON.stringify({ id: 'x', translation: 'const user = "艾达";' }), code)).toThrow(
      '代码结构',
    );
  });
});
