import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { cacheKey, mergePageCache } from '@/src/services/cache';
import { defaults } from '@/src/services/config';
import { recordUsage } from '@/src/services/usage';
import { translationPrompt } from '@/src/core/prompt';
import { translateBatch } from '@/src/core/model';
import { getTask, startTask, startTaskSchema } from '@/src/core/tasks';

vi.mock('@/src/services/usage', () => ({ recordUsage: vi.fn() }));
vi.mock('@/src/core/model', () => ({ translateBatch: vi.fn() }));

it('shares one paid request for concurrent translations with a partial cache hit', async () => {
  const preference = defaults.translationPreference;
  const prompt = translationPrompt('one_click', preference);
  const url = 'https://docs.test/guide';
  const cached = await cacheKey('one_click', { kind: 'text', text: 'Old' }, prompt);
  await mergePageCache(await cacheKey('one_click', { pageUrl: url }, prompt), { [cached]: '旧' });
  const input = startTaskSchema.parse({
    type: 'start-task',
    mode: 'one_click',
    meta: { url },
    units: [
      { kind: 'text', id: '0', text: 'Old' },
      { kind: 'text', id: '1', text: 'New' },
    ],
  });
  const profile = {
    id: 'p',
    name: 'test',
    provider: 'custom',
    model: 'gpt-test',
    baseUrl: 'https://local.invalid/v1',
    apiKey: '',
    temperature: null,
    contextLength: 4096,
    maxConcurrency: 1,
    requestTimeout: 5,
  };
  const settings = { ...defaults, activeProfileId: profile.id, profiles: [profile] };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(recordUsage).mockImplementation(async () => {
    await gate;
  });
  vi.mocked(translateBatch).mockImplementation(async () => {
    await gate;
    return '{"id":"1","value":"新"}';
  });
  const starts = Promise.all([startTask(input, settings), startTask(input, settings)]);
  try {
    await vi.waitFor(() => expect(recordUsage).toHaveBeenCalled());
    expect(recordUsage).toHaveBeenCalledTimes(1);
  } finally {
    release();
  }
  const [first, second] = await starts;
  expect(first).toBe(second);
  await vi.waitFor(() => expect(getTask(first)?.status).toBe('completed'));
  expect(getTask(first)?.results).toEqual({ '0': '旧', '1': '新' });
  expect(translateBatch).toHaveBeenCalledTimes(1);
});
