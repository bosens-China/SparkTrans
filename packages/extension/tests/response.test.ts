import { describe, expect, it } from 'vitest';
import {
  hasTranslationContent,
  JsonlTranslationStream,
  parseStreamingTranslations,
  parseTranslations,
} from '@/src/dom/response';
import type { Unit } from '@/src/shared/types';

const units: Unit[] = [
  { id: '1', text: 'a', kind: 'text' },
  { id: '2', text: 'b', kind: 'text' },
];
describe('parseTranslations', () => {
  it('matches by id even when results are out of order', () => {
    expect(parseTranslations('{"id":"2","value":"乙"}\n{"id":"1","value":"甲"}', units)).toEqual(
      new Map([
        ['2', '乙'],
        ['1', '甲'],
      ]),
    );
  });

  it('preserves original text for omitted or skipped ids for a mixed text and code batch', () => {
    const mixed: Unit[] = [
      { id: '1', text: '["Hello ","world"]', grouped: true, kind: 'text' },
      { id: '2', text: 'const x = 1;', kind: 'code' },
      { id: '3', text: 'Translate me', kind: 'text' },
    ];
    expect(parseTranslations('{"id":"3","value":"翻译我"}', mixed)).toEqual(
      new Map([
        ['1', '["Hello ","world"]'],
        ['2', 'const x = 1;'],
        ['3', '翻译我'],
      ]),
    );
    expect(parseTranslations('{"id":"1","skip":true}', mixed)).toEqual(
      new Map([
        ['1', '["Hello ","world"]'],
        ['2', 'const x = 1;'],
        ['3', 'Translate me'],
      ]),
    );
    expect(parseTranslations('', mixed)).toEqual(
      new Map([
        ['1', '["Hello ","world"]'],
        ['2', 'const x = 1;'],
        ['3', 'Translate me'],
      ]),
    );
  });

  it('throws on truncated JSON or when all returned entries have invalid ids/keys, while trusting LLM code translations and ignoring unknown targets', () => {
    expect(() => parseTranslations('{"id":"1","value":"broken', units)).toThrow('无效的 JSONL');
    expect(() => parseTranslations('{"id":"999","value":"甲"}', units)).toThrow('标识无效或重复');
    expect(() => parseTranslations('{"wrong":"1"}', units)).toThrow('标识无效或重复');

    const batch: Unit[] = [
      { id: 'm', text: 'Hello', kind: 'text' },
      { id: 'c', text: 'const name = "Ada";', kind: 'code' },
      { id: 'ok', text: 'Hi', kind: 'text' },
    ];
    const response = [
      '```jsonl',
      '{"id":"m/g0","value":"容器不是文本"}',
      JSON.stringify({ id: 'c', value: 'const user = "艾达";' }),
      '{"id":"ok","value":"嗨"}',
      '```',
    ].join('\n');
    expect(parseTranslations(response, batch)).toEqual(
      new Map([
        ['m', 'Hello'],
        ['c', 'const user = "艾达";'],
        ['ok', '嗨'],
      ]),
    );
  });

  it('rejects unknown IDs and keeps the first valid value for duplicate IDs', () => {
    expect(() => parseTranslations('{"id":"3","value":"甲"}', units)).toThrow();
    expect(parseTranslations('{"id":"1","value":"甲"}\n{"id":"1","value":"乙"}', units)).toEqual(
      new Map([
        ['1', '甲'],
        ['2', 'b'],
      ]),
    );
  });

  it('parses complete streaming JSONL lines (including trailing }) and ignores incomplete or invalid lines', () => {
    const partialIncomplete = '{"id":"1","value":"甲';
    expect(parseStreamingTranslations(partialIncomplete, units)).toEqual(new Map());

    const completeWithoutTrailingNewline = '{"id":"1","skip":true}';
    expect(parseStreamingTranslations(completeWithoutTrailingNewline, units)).toEqual(new Map([['1', 'a']]));

    const stream = [
      '{"id":"1","value":"甲"}',
      '{"id":"2","value":"broken', // incomplete line without trailing newline
    ].join('\n');
    expect(parseStreamingTranslations(stream, units)).toEqual(new Map([['1', '甲']]));

    const mixed: Unit[] = [
      { id: 'm', text: 'Hello', kind: 'text' },
      { id: 'c', text: 'const name = "Ada";', kind: 'code' },
      { id: 'ok', text: 'Hi', kind: 'text' },
    ];
    const invalidLines = [
      '{"id":"m/g0","value":"容器不是文本"}',
      JSON.stringify({ id: 'c', value: 'const user = "艾达";' }),
      '{"id":"ok","value":"嗨"}',
      '',
    ].join('\n');
    expect(parseStreamingTranslations(invalidLines, mixed)).toEqual(
      new Map([
        ['c', 'const user = "艾达";'],
        ['ok', '嗨'],
      ]),
    );
  });

  it('streams grouped code child updates immediately and trusts LLM code edits', () => {
    const source = ['const name = ', '"Hello"', ';'];
    const code: Unit = { id: 'c', kind: 'code', text: JSON.stringify(source), grouped: true };
    const stream = new JsonlTranslationStream([code]);
    expect(stream.pushDelta(JSON.stringify({ id: 'c/1', value: '"你好"' }) + '\n')).toEqual([
      { id: 'c', translation: JSON.stringify([source[0], '"你好"', source[2]]) },
    ]);
    expect(parseTranslations('{"id":"c","value":"const other = "}', [code]).get('c')).toBe(
      JSON.stringify(['const other = ', '"Hello"', ';']),
    );
  });

  it('detects whether a JSONL response contains translation entries', () => {
    expect(hasTranslationContent('')).toBe(false);
    expect(hasTranslationContent('   \n\t ')).toBe(false);
    expect(hasTranslationContent('```jsonl\n```')).toBe(false);
    expect(hasTranslationContent('{"id":"1","value":"甲"}')).toBe(true);
  });

  it('incrementally parses JSONL deltas across arbitrary chunk splits without re-emitting lines', () => {
    const stream = new JsonlTranslationStream(units);
    expect(stream.pushDelta('{"id":"1","val')).toEqual([]);
    expect(stream.pushDelta('ue":"甲"}\n{"id":"2","skip":')).toEqual([{ id: '1', translation: '甲' }]);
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
    expect(cumulative.pushCumulative('{"id":"1","value":"甲"}\n')).toEqual([{ id: '1', translation: '甲' }]);
    expect(cumulative.pushCumulative('{"id":"1","value":"甲"}\n{"id":"2","value":"乙"}')).toEqual([
      { id: '2', translation: '乙' },
    ]);
  });
});
