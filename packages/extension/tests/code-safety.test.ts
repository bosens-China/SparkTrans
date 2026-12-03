import { expect, it } from 'vitest';
import { codeIsSafe } from '@/src/dom/code-safety';

it('accepts translations in comments and strings while protecting code and interpolation', () => {
  const code = 'const name = `Ada`; // hello';
  expect(codeIsSafe(code, 'const name = `艾达`; // 你好')).toBe(true);
  expect(codeIsSafe(code, 'const user = `艾达`; // 你好')).toBe(false);
  expect(codeIsSafe('const x = "Ada";', 'const x = "Ada"; danger();')).toBe(false);
  expect(codeIsSafe('console.log(`Hello ${user}`);', 'console.log(`你好 ${admin}`);')).toBe(false);
  expect(codeIsSafe('const greeting = `Hello ${user}`;', 'const greeting = `你好 ${admin}`;')).toBe(false);
  expect(codeIsSafe('const greeting = `Hello ${user}`;', 'const greeting = `你好 ${user}`;')).toBe(true);
  expect(codeIsSafe('echo "Hello $USER"', 'echo "你好 $ADMIN"')).toBe(false);
  expect(codeIsSafe('echo "Hello $USER"', 'echo "你好 $USER"')).toBe(true);
  expect(codeIsSafe('// Read https://example.com/docs', '// 阅读 https://malicious.example')).toBe(false);
  expect(codeIsSafe('const url = "https://example.com/docs";', 'const url = "https://malicious.example";')).toBe(false);
  expect(codeIsSafe('```js\nconst name = "Ada";\n```\n', '```js\nconst name = "艾达";\n```\n')).toBe(true);
  expect(codeIsSafe('```js\nconst name = "Ada";\n```\n', '```js\nconst name = "艾达";\n```\nextra')).toBe(false);
});
