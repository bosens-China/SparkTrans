import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cacheKey,
  clearCache,
  clearDomainCache,
  deleteCache,
  listCaches,
  mergePageCache,
  readCache,
  writeCache,
  writeCaches,
} from '@/src/services/cache';
import { normalizePageCacheUrl } from '@/src/shared/urls';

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

  it('normalizes page cache URLs by stripping anchor hashes while keeping SPA hash routes', () => {
    expect(normalizePageCacheUrl('https://docs.dev/guide#安装')).toBe('https://docs.dev/guide');
    expect(normalizePageCacheUrl('https://docs.dev/guide?v=2#配置')).toBe('https://docs.dev/guide?v=2');
    expect(normalizePageCacheUrl('https://app.dev/#/orders')).toBe('https://app.dev/#/orders');
    expect(normalizePageCacheUrl('https://app.dev/#!/settings?tab=1')).toBe('https://app.dev/#!/settings?tab=1');
    expect(normalizePageCacheUrl('not-a-url')).toBeUndefined();
  });

  it('merges incremental units into a single page record and purges legacy one_click entries', async () => {
    await writeCaches([
      { key: 'legacy-unit', mode: 'one_click', version: 1, results: { value: '旧' }, domain: 'docs.dev' },
      { key: 'immersive-1', mode: 'immersive', results: { '0': '沉浸译文' }, domain: 'docs.dev' },
    ]);
    await mergePageCache('page-1', { u1: '正文', u2: '折叠问题' }, [], undefined, {
      domain: 'docs.dev',
      url: 'https://docs.dev/guide',
      title: 'Guide',
    });
    await mergePageCache('page-1', { u3: '评论' }, ['u1']);
    const page = await readCache('page-1');
    expect(page?.results).toEqual({ u2: '折叠问题', u3: '评论' });
    const all = await listCaches();
    expect(all.map((item) => item.key).sort()).toEqual(['immersive-1', 'page-1']);
  });
});
