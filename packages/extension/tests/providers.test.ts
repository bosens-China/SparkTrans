import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { STORAGE } from '@/src/shared/constants';
import { fetchModels, findModel, parseModelsDevCatalog, providers, syncCatalog } from '@/src/services/providers';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('uses offline provider metadata and requires context for unknown models', () => {
  expect(providers.find((item) => item.id === 'deepseek')?.baseUrl).toBe('https://api.deepseek.com');
  expect(findModel('deepseek', 'deepseek-flash')?.contextLength).toBeGreaterThan(0);
  expect(findModel('deepseek', 'unknown-model')).toBeUndefined();
});

it('fetches model IDs from the configured endpoint using its key', async () => {
  let authorization = '';
  let path = '';
  const server = createServer((request, response) => {
    path = request.url ?? '';
    authorization = request.headers.authorization ?? '';
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data: [{ id: 'model-b' }, { id: 'model-a' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    expect(await fetchModels(`http://127.0.0.1:${port}/v1`, 'test-key')).toEqual(['model-a', 'model-b']);
    expect(path).toBe('/v1/models');
    expect(authorization).toBe('Bearer test-key');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('syncs remote models.dev catalog at most once per day and caches in storage', async () => {
  let hits = 0;
  const server = createServer((_request, response) => {
    hits++;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        openai: {
          models: {
            'gpt-next': {
              id: 'gpt-next',
              name: 'GPT Next',
              limit: { context: 256000 },
              modalities: { input: ['text'], output: ['text'] },
            },
          },
        },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const store: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: store[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(store, items);
        }),
      },
    },
  });
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api.json`;
    const first = await syncCatalog(false, url);
    expect(first.updated).toBe(true);
    expect(first.catalog.source).toBe('remote');
    expect(findModel('openai', 'gpt-next', first.catalog.providers)?.contextLength).toBe(256000);
    const second = await syncCatalog(false, url);
    expect(second.updated).toBe(false);
    expect(hits).toBe(1);
    const forced = await syncCatalog(true, url);
    expect(forced.updated).toBe(true);
    expect(hits).toBe(2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('parses valid text models and ignores deprecated or non-text entries', () => {
  const parsed = parseModelsDevCatalog({
    openai: {
      models: {
        ok: { id: 'ok', name: 'OK', limit: { context: 128000 }, modalities: { input: ['text'], output: ['text'] } },
        old: {
          id: 'old',
          name: 'Old',
          status: 'deprecated',
          limit: { context: 128000 },
          modalities: { input: ['text'], output: ['text'] },
        },
        audio: {
          id: 'audio',
          name: 'Audio',
          limit: { context: 128000 },
          modalities: { input: ['audio'], output: ['audio'] },
        },
      },
    },
  });
  expect(parsed.find((p) => p.id === 'openai')?.models).toEqual([{ id: 'ok', name: 'OK', contextLength: 128000 }]);
  expect(parsed.some((p) => p.id === 'ollama')).toBe(true);
});

it.each(['bundled', 'older', 'refresh failed'])(
  'preserves the cached catalog when the bridge returns %s and direct refresh fails',
  async (scenario) => {
    const current = { providers: [providers[0]!], generatedAt: 'today', updatedAt: 100 };
    const set = vi.fn();
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => ({ [STORAGE.providerCatalogKey]: current }), set } },
    });
    const bridge = {
      ...current,
      source: scenario === 'bundled' ? 'bundled' : 'remote',
      updatedAt: scenario === 'bundled' ? 0 : scenario === 'older' ? 90 : 100,
      ...(scenario === 'refresh failed' ? { refreshFailed: true } : {}),
    };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ code: 'OK', message: 'OK', data: bridge }))
        .mockResolvedValueOnce(new Response(null, { status: 503 })),
    );
    const result = await syncCatalog(true, undefined, 'http://127.0.0.1:17455');
    expect(result.updated).toBe(false);
    expect(result.error).toContain('503');
    expect(result.catalog.updatedAt).toBe(100);
    expect(result.catalog.source).toBe('remote');
    expect(set).not.toHaveBeenCalled();
  },
);
