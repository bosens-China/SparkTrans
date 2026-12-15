import { afterEach, expect, it, vi } from 'vitest';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import {
  changeSettings,
  requiredContextProfileSchema,
  resolveReadyProfile,
  settingsSchema,
} from '@/src/services/config';
import { DEFAULT_TRANSLATION_PROMPT } from '@/src/shared/constants';

afterEach(() => vi.unstubAllGlobals());

it('keeps older profiles, strips removed fields, and fills new settings with safe defaults', () => {
  const settings = settingsSchema.parse({
    profiles: [
      { id: 'p', name: 'Legacy', baseUrl: 'https://example.com/v1', apiKey: 'test-key', model: 'm', chunkSize: 3000 },
    ],
    activeProfileId: 'p',
    targetLanguage: '中文',
    locale: 'en',
  });
  expect(settings.profiles[0]).toMatchObject({
    id: 'p',
    apiKey: 'test-key',
    model: 'm',
    maxConcurrency: 9,
    requestTimeout: 60,
    temperature: 0.3,
  });
  expect(settings.profiles[0]?.contextLength).toBeUndefined();
  expect(settings).toMatchObject({
    translationPreference: DEFAULT_TRANSLATION_PROMPT,
    translateCodeBlocks: true,
    bridgeUrl: BRIDGE_DEFAULTS.url,
    chatgptWelcomeSeen: false,
    readerSettings: {
      fontSize: '16',
      width: '860',
      defaultTocOpen: true,
      theme: 'auto',
      lightTheme: 'paper',
    },
  });
});

it('requires contextLength when validating a new or edited supplier profile', () => {
  const missing = requiredContextProfileSchema.safeParse({
    id: 'p',
    name: 'Test',
    baseUrl: 'https://example.com/v1',
    apiKey: '',
    model: 'm',
  });
  expect(missing.success).toBe(false);

  const valid = requiredContextProfileSchema.safeParse({
    id: 'p',
    name: 'Test',
    baseUrl: 'https://example.com/v1',
    apiKey: '',
    model: 'm',
    contextLength: 128000,
    maxConcurrency: 20,
  });
  expect(valid.success).toBe(true);

  const zeroConcurrency = requiredContextProfileSchema.safeParse({
    id: 'p',
    name: 'Test',
    baseUrl: 'https://example.com/v1',
    apiKey: '',
    model: 'm',
    contextLength: 128000,
    maxConcurrency: 0,
  });
  expect(zeroConcurrency.success).toBe(false);
});

it('serializes concurrent settings changes so neither one is lost', async () => {
  let stored: unknown = { profiles: [] };
  let tail: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', {
    locks: {
      request: (_key: string, callback: () => Promise<unknown>) => {
        const next = tail.then(callback);
        tail = next.catch(() => {});
        return next;
      },
    },
  });
  vi.stubGlobal('browser', {
    storage: {
      local: {
        get: async () => ({ settings: structuredClone(stored) }),
        set: async (value: { settings: unknown }) => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          stored = structuredClone(value.settings);
        },
      },
    },
  });
  await Promise.all([
    changeSettings((current) => ({ ...current, translateCodeBlocks: false })),
    changeSettings((current) => ({ ...current, translationPreference: 'Translate into English' })),
  ]);
  expect(settingsSchema.parse(stored)).toMatchObject({
    translateCodeBlocks: false,
    translationPreference: 'Translate into English',
  });
});

it('requires the selected chat profile to have a context length', () => {
  const legacy = { id: 'legacy', name: 'Legacy', baseUrl: 'https://example.com', model: 'm', apiKey: '' };
  const settings = settingsSchema.parse({
    activeProfileId: legacy.id,
    profiles: [legacy, { ...legacy, id: 'ready', contextLength: 8192 }],
  });
  expect(resolveReadyProfile(settings)).toBeUndefined();
  expect(resolveReadyProfile({ ...settings, activeProfileId: 'ready' })?.id).toBe('ready');
});
