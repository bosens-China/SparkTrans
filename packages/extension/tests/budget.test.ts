import { expect, it } from 'vitest';
import { inputBudget } from '@/src/core/budget';
import type { Profile } from '@/src/services/config';

const profile: Profile = {
  id: 'p',
  name: 'test',
  provider: 'custom',
  baseUrl: 'http://localhost/v1',
  apiKey: '',
  model: 'model',
  contextLength: 4000,
  temperature: 0.3,
  maxConcurrency: 3,
  requestTimeout: 60,
};

it('reserves half the context minus prompt overhead and safety margin', () => {
  const normal = inputBudget(profile, 'one_click', '翻译成中文');
  expect(normal).toBeGreaterThan(0);
  expect(normal).toBeLessThan(2000);
  expect(inputBudget(profile, 'one_click', 'x'.repeat(200))).toBeLessThan(normal);
  expect(() => inputBudget({ ...profile, contextLength: undefined }, 'one_click', '')).toThrow('上下文长度');
  expect(() => inputBudget({ ...profile, contextLength: 256 }, 'one_click', '')).toThrow('上下文长度');
});
