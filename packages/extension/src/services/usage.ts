import { STORAGE } from '@/src/shared/constants';

export type UsageSource = 'translation' | 'chat';

export interface UsageRecord {
  id: string;
  day: string;
  model: string;
  input: number;
  output: number;
  estimated: boolean;
  cacheHit?: boolean;
  source?: UsageSource;
}

const DATABASE = STORAGE.usageDbName;
const STORE = STORAGE.usageStoreName;

function openUsage(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export async function recordUsage(
  model: string,
  input: number,
  output: number,
  estimated: boolean,
  cacheHit = false,
  source: UsageSource = 'translation',
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openUsage();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({
        id: crypto.randomUUID(),
        day: localDay(new Date()),
        model,
        input,
        output,
        estimated,
        cacheHit,
        source,
      } satisfies UsageRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listUsage(): Promise<UsageRecord[]> {
  const db = await openUsage();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result as UsageRecord[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
