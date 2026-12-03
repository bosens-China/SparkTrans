import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cacheKey,
  clearCache,
  clearDomainCache,
  deleteCache,
  listCaches,
  readCache,
  writeCache,
  writeCaches,
} from '@/src/services/cache';

afterEach(async () => clearCache());

describe('translation cache', () => {
  it('isolates modes and prompts while ignoring the model', async () => {
    expect(await cacheKey('one_click', 'hello', 'zh')).not.toBe(await cacheKey('immersive', 'hello', 'zh'));
    expect(await cacheKey('one_click', 'hello', 'zh')).not.toBe(await cacheKey('one_click', 'hello', 'en'));
  });

  it('evicts the least recently used entry and clears only the requested mode', async () => {
    await writeCache('a', 'one_click', { a: 'A' }, { entries: 2, bytes: 10000 });
    await writeCache('b', 'immersive', { b: 'B' }, { entries: 2, bytes: 10000 });
    await new Promise((resolve) => setTimeout(resolve, 2));
    await readCache('a');
    await new Promise((resolve) => setTimeout(resolve, 2));
    await writeCache('c', 'one_click', { c: 'C' }, { entries: 2, bytes: 10000 });
    expect(await readCache('b')).toBeUndefined();
    expect((await readCache('a'))?.results.a).toBe('A');
    await clearCache('one_click');
    expect(await readCache('a')).toBeUndefined();
  });

  it('writes a batch transactionally', async () => {
    await writeCaches(
      [
        { key: 'a', mode: 'one_click', results: { a: 'A' } },
        { key: 'b', mode: 'immersive', results: { b: 'B' } },
      ],
      { entries: 10, bytes: 10000 },
    );
    expect((await readCache('a'))?.results.a).toBe('A');
    expect((await readCache('b'))?.results.b).toBe('B');
  });

  it('lists and clears caches by domain and key', async () => {
    await writeCaches([
      {
        key: 'k1',
        mode: 'one_click',
        results: { '0': '一' },
        domain: 'react.dev',
        url: 'https://react.dev/learn',
        title: 'Learn',
      },
      {
        key: 'k2',
        mode: 'immersive',
        results: { '0': '二' },
        domain: 'react.dev',
        url: 'https://react.dev/ref',
        title: 'Ref',
      },
      {
        key: 'k3',
        mode: 'immersive',
        results: { '0': '三' },
        domain: 'vite.dev',
        url: 'https://vite.dev/guide',
        title: 'Guide',
      },
    ]);
    expect((await listCaches()).map((item) => item.key).sort()).toEqual(['k1', 'k2', 'k3']);
    expect(await clearDomainCache('react.dev', 'one_click')).toBe(1);
    expect((await listCaches()).map((item) => item.key).sort()).toEqual(['k2', 'k3']);
    await deleteCache('k3');
    expect((await listCaches()).map((item) => item.key)).toEqual(['k2']);
  });
});
