import { LIMITS, STORAGE } from '@/src/shared/constants';
import type { TranslationMode, UsageSummary } from '@/src/shared/types';

export interface CacheMeta {
  domain?: string;
  url?: string;
  title?: string;
}

export interface CacheEntry {
  key: string;
  mode: TranslationMode;
  results: Record<string, string>;
  accessedAt: number;
  size: number;
  usage?: UsageSummary[];
  domain?: string;
  url?: string;
  title?: string;
}

const DB_NAME = STORAGE.cacheDbName;
const STORE = STORAGE.cacheStoreName;
const MAX_ENTRIES = LIMITS.defaultCacheEntries;
const MAX_BYTES = LIMITS.defaultCacheMegabytes * 1024 * 1024;
export const UNKNOWN_CACHE_DOMAIN = '__unknown__';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function cacheKey(mode: TranslationMode, content: unknown, prompt: string): Promise<string> {
  const input = new TextEncoder().encode(JSON.stringify([mode, content, prompt]));
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

export async function readCache(key: string, meta?: CacheMeta): Promise<CacheEntry | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(key);
      let entry: CacheEntry | undefined;
      request.onsuccess = () => {
        entry = request.result as CacheEntry | undefined;
        if (entry) {
          entry.accessedAt = Date.now();
          if (meta?.domain && !entry.domain) entry.domain = meta.domain;
          if (meta?.url && !entry.url) entry.url = meta.url;
          if (meta?.title && !entry.title) entry.title = meta.title;
          store.put(entry);
        }
      };
      tx.oncomplete = () => resolve(entry);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function readCaches(keys: string[]): Promise<Map<string, CacheEntry>> {
  if (!keys.length) return new Map();
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const entries = new Map<string, CacheEntry>();
      for (const key of new Set(keys)) {
        const request = store.get(key);
        request.onsuccess = () => {
          const entry = request.result as CacheEntry | undefined;
          if (entry) {
            entry.accessedAt = Date.now();
            entries.set(key, entry);
            store.put(entry);
          }
        };
      }
      tx.oncomplete = () => resolve(entries);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function writeCache(
  key: string,
  mode: TranslationMode,
  results: Record<string, string>,
  limits: { entries: number; bytes: number } = { entries: MAX_ENTRIES, bytes: MAX_BYTES },
  meta?: CacheMeta,
): Promise<void> {
  return writeCaches([{ key, mode, results, ...meta }], limits);
}

export async function writeCaches(
  items: {
    key: string;
    mode: TranslationMode;
    results: Record<string, string>;
    usage?: UsageSummary[];
    domain?: string;
    url?: string;
    title?: string;
  }[],
  limits: { entries: number; bytes: number } = { entries: MAX_ENTRIES, bytes: MAX_BYTES },
  invalidate: string[] = [],
): Promise<void> {
  if (!items.length && !invalidate.length) return;
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const key of invalidate) store.delete(key);
      const request = store.getAll();
      request.onsuccess = () => {
        const replacements = new Map(
          items.map((item) => [
            item.key,
            {
              ...item,
              accessedAt: Date.now(),
              size: new TextEncoder().encode(JSON.stringify({ results: item.results, usage: item.usage })).byteLength,
            } satisfies CacheEntry,
          ]),
        );
        const entries = (request.result as CacheEntry[]).filter((entry) => !replacements.has(entry.key));
        entries.push(...replacements.values());
        entries.sort((a, b) => a.accessedAt - b.accessedAt);
        let bytes = entries.reduce((sum, item) => sum + item.size, 0);
        while (entries.length > limits.entries || bytes > limits.bytes) {
          const oldest = entries.shift();
          if (!oldest) break;
          bytes -= oldest.size;
          store.delete(oldest.key);
          replacements.delete(oldest.key);
        }
        for (const entry of replacements.values()) store.put(entry);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listCaches(): Promise<CacheEntry[]> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => {
        const entries = (request.result as CacheEntry[]) ?? [];
        entries.sort((a, b) => b.accessedAt - a.accessedAt);
        resolve(entries);
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function deleteCache(key: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearDomainCache(domain: string, mode?: TranslationMode): Promise<number> {
  const db = await openDatabase();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const cursor = store.openCursor();
      let deleted = 0;
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        const entry = current.value as CacheEntry;
        const entryDomain = entry.domain || UNKNOWN_CACHE_DOMAIN;
        if (entryDomain === domain && (!mode || entry.mode === mode)) {
          current.delete();
          deleted++;
        }
        current.continue();
      };
      tx.oncomplete = () => resolve(deleted);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearCache(mode?: TranslationMode): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      if (!mode) store.clear();
      else {
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) return;
          if ((current.value as CacheEntry).mode === mode) current.delete();
          current.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
