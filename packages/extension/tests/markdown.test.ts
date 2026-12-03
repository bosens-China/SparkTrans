import { expect, it } from 'vitest';
import { markdownUnits } from '@/src/dom/markdown';

it('keeps fenced code together and preserves document order', () => {
  const result = markdownUnits('Hello\n\n```js\n// hi\n\nconst x = 1;\n```\n\nWorld');
  expect(result.map((unit) => unit.kind)).toEqual(['text', 'code', 'text']);
  expect(result[1]?.text).toContain('const x = 1;');
  expect(result.map((unit) => unit.text).join('')).toContain('Hello');
});

it('does not split a formula or close a longer fence too early', () => {
  const result = markdownUnits('$$\nx\n\ny\n$$\n\n````js\n```\nconst x = 1;\n````\n\nDone');
  expect(result).toHaveLength(3);
  expect(result[0]?.text).toContain('x\n\ny');
  expect(result[1]?.kind).toBe('code');
  expect(result[1]?.text).toContain('const x = 1;');
});
