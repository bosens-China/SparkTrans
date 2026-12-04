import { describe, expect, it } from 'vitest';
import { JsonlTranslationStream, parseStreamingTranslations, parseTranslations } from '@/src/dom/response';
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

  it('preserves original text for omitted or skipped ids while validating markers and code', () => {
    const mixed: Unit[] = [
      { id: '1', text: '⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧', kind: 'text' },
      { id: '2', text: 'const x = 1;', kind: 'code' },
      { id: '3', text: 'Translate me', kind: 'text' },
    ];
    expect(parseTranslations('{"id":"3","translation":"翻译我"}', mixed)).toEqual(
      new Map([
        ['1', '⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧'],
        ['2', 'const x = 1;'],
        ['3', '翻译我'],
      ]),
    );
    expect(parseTranslations('{"id":"1","skip":true}', mixed)).toEqual(
      new Map([
        ['1', '⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧'],
        ['2', 'const x = 1;'],
        ['3', 'Translate me'],
      ]),
    );
    expect(parseTranslations('', mixed)).toEqual(
      new Map([
        ['1', '⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧'],
        ['2', 'const x = 1;'],
        ['3', 'Translate me'],
      ]),
    );
  });

  it('throws on truncated JSON or when all returned entries have invalid ids/keys, but isolates single unsafe code/marker item', () => {
    expect(() => parseTranslations('{"id":"1","translation":"broken', units)).toThrow('无效的 JSONL');
    expect(() => parseTranslations('{"id":"999","translation":"甲"}', units)).toThrow('标识无效或重复');
    expect(() => parseTranslations('{"wrong":"1"}', units)).toThrow('标识无效或重复');

    const batch: Unit[] = [
      { id: 'm', text: '⟦SPARK_NODE_0⟧Hello⟦SPARK_NODE_1⟧', kind: 'text' },
      { id: 'c', text: 'const name = "Ada";', kind: 'code', lang: 'js' },
      { id: 'ok', text: 'Hi', kind: 'text' },
    ];
    const response = [
      '```jsonl',
      '{"id":"m","translation":"丢了标记"}',
      JSON.stringify({ id: 'c', translation: 'const user = "艾达";' }),
      '{"id":"ok","translation":"嗨"}',
      '```',
    ].join('\n');
    expect(parseTranslations(response, batch)).toEqual(
      new Map([
        ['m', '⟦SPARK_NODE_0⟧Hello⟦SPARK_NODE_1⟧'],
        ['c', 'const name = "Ada";'],
        ['ok', '嗨'],
      ]),
    );
  });

  it('rejects duplicate, unknown ids or missing markers inside strict batch by rejecting all-invalid responses or preserving safe fallback', () => {
    expect(() => parseTranslations('{"id":"3","translation":"甲"}', units)).toThrow();
    expect(parseTranslations('{"id":"1","translation":"甲"}\n{"id":"1","translation":"乙"}', units)).toEqual(
      new Map([
        ['1', '甲'],
        ['2', 'b'],
      ]),
    );
  });

  it('parses complete streaming JSONL lines (including trailing }) and ignores incomplete or invalid lines', () => {
    const partialIncomplete = '{"id":"1","translation":"甲';
    expect(parseStreamingTranslations(partialIncomplete, units)).toEqual(new Map());

    const completeWithoutTrailingNewline = '{"id":"1","skip":true}';
    expect(parseStreamingTranslations(completeWithoutTrailingNewline, units)).toEqual(new Map([['1', 'a']]));

    const stream = [
      '{"id":"1","translation":"甲"}',
      '{"id":"2","translation":"broken', // incomplete line without trailing newline
    ].join('\n');
    expect(parseStreamingTranslations(stream, units)).toEqual(new Map([['1', '甲']]));

    const mixed: Unit[] = [
      { id: 'm', text: '⟦SPARK_NODE_0⟧Hello⟦SPARK_NODE_1⟧', kind: 'text' },
      { id: 'c', text: 'const name = "Ada";', kind: 'code' },
      { id: 'ok', text: 'Hi', kind: 'text' },
    ];
    const invalidLines = [
      '{"id":"m","translation":"丢了标记"}',
      JSON.stringify({ id: 'c', translation: 'const user = "艾达";' }),
      '{"id":"ok","translation":"嗨"}',
      '',
    ].join('\n');
    expect(parseStreamingTranslations(invalidLines, mixed)).toEqual(new Map([['ok', '嗨']]));
  });

  it('incrementally parses JSONL deltas across arbitrary chunk splits without re-emitting lines', () => {
    const stream = new JsonlTranslationStream(units);
    expect(stream.pushDelta('{"id":"1","trans')).toEqual([]);
    expect(stream.pushDelta('lation":"甲"}\n{"id":"2","skip":')).toEqual([{ id: '1', translation: '甲' }]);
    // Second line finishes without trailing newline and emits immediately when balanced } completes
    expect(stream.pushDelta('true}')).toEqual([{ id: '2', translation: 'b' }]);
    // Trailing newline after completed line does not emit duplicates
    expect(stream.pushDelta('\n')).toEqual([]);
    expect(stream.getResults()).toEqual(
      new Map([
        ['1', '甲'],
        ['2', 'b'],
      ]),
    );

    const cumulative = new JsonlTranslationStream(units);
    expect(cumulative.pushCumulative('{"id":"1","translation":"甲"}\n')).toEqual([{ id: '1', translation: '甲' }]);
    expect(cumulative.pushCumulative('{"id":"1","translation":"甲"}\n{"id":"2","translation":"乙"}')).toEqual([
      { id: '2', translation: '乙' },
    ]);
  });
});
