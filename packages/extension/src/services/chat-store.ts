import type { ChatConversation, ChatConversationSummary, ChatMessage, ChatStorageStats } from '@/src/shared/chat-types';
import { LIMITS, STORAGE } from '@/src/shared/constants';
import { normalizePageCacheUrl } from '@/src/shared/urls';

const DB_NAME = STORAGE.chatDbName;
const DB_VERSION = 2;
const SUMMARIES = 'summaries';
const STORE = STORAGE.chatStoreName;
export const DEFAULT_CHAT_LIMIT_BYTES = LIMITS.defaultChatMegabytes * 1024 * 1024;
export const UNKNOWN_CHAT_DOMAIN = '__unknown__';

function normalizeDomain(url: string, fallbackDomain?: string): string {
  if (fallbackDomain?.trim()) return fallbackDomain.trim().toLowerCase();
  try {
    return new URL(url).hostname.toLowerCase() || UNKNOWN_CHAT_DOMAIN;
  } catch {
    return UNKNOWN_CHAT_DOMAIN;
  }
}

function normalizeUrl(url: string): string {
  return normalizePageCacheUrl(url) ?? url;
}

function conversationByteSize(conv: Omit<ChatConversation, 'size'>): number {
  return new TextEncoder().encode(JSON.stringify(conv)).byteLength;
}

function toSummary(conv: ChatConversation): ChatConversationSummary {
  const lastMsg = [...conv.messages].reverse().find((m) => m.content.trim().length > 0);
  const preview = (lastMsg?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    id: conv.id,
    domain: conv.domain,
    url: conv.url,
    title: conv.title,
    pinned: conv.pinned,
    messageCount: conv.messages.length,
    preview,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    accessedAt: conv.accessedAt,
    size: conv.size,
  };
}

function openChatDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.objectStoreNames.contains(STORE)
        ? request.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: 'id' });
      const summaries = db.createObjectStore(SUMMARIES, { keyPath: 'id' });
      summaries.createIndex('domain', 'domain');
      const backfill = store.openCursor();
      backfill.onsuccess = () => {
        const cursor = backfill.result;
        if (!cursor) return;
        summaries.put(toSummary(cursor.value));
        cursor.continue();
      };
      if (!store.indexNames.contains('domain')) store.createIndex('domain', 'domain');
      if (!store.indexNames.contains('url')) store.createIndex('url', 'url');
      if (!store.indexNames.contains('updatedAt')) store.createIndex('updatedAt', 'updatedAt');
      if (!store.indexNames.contains('accessedAt')) store.createIndex('accessedAt', 'accessedAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

export interface SaveConversationResult {
  conversation: ChatConversation;
  stats: ChatStorageStats;
  evictedCount: number;
}

type ConversationInput = Omit<ChatConversation, 'size'>;

function prepareEntry(input: ConversationInput, limitBytes: number): ChatConversation {
  const now = Date.now();
  const normalizedUrl = normalizeUrl(input.url);
  const base: Omit<ChatConversation, 'size'> = {
    id: input.id,
    domain: normalizeDomain(normalizedUrl, input.domain),
    url: normalizedUrl,
    title: input.title.trim() || '新对话',
    pinned: Boolean(input.pinned),
    ...(input.pageMarkdown ? { pageMarkdown: input.pageMarkdown.slice(0, LIMITS.chatMarkdownSnapshotMaxChars) } : {}),
    messages: input.messages,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
    accessedAt: input.accessedAt || now,
  };
  const size = conversationByteSize(base);
  if (size > limitBytes) {
    throw new Error('单条对话内容已超过存储上限，请新建对话或清理历史记录。');
  }
  return { ...base, size };
}

async function writeConversation(
  id: string,
  change: (current: ChatConversation | undefined) => ConversationInput | undefined,
  limitBytes: number,
): Promise<SaveConversationResult | undefined> {
  const db = await openChatDb();
  try {
    return await new Promise<SaveConversationResult | undefined>((resolve, reject) => {
      const tx = db.transaction([STORE, SUMMARIES], 'readwrite');
      const store = tx.objectStore(STORE);
      const summaries = tx.objectStore(SUMMARIES);
      const currentReq = store.get(id);
      const allReq = summaries.getAll();
      let result: SaveConversationResult | undefined;
      let txError: Error | undefined;

      allReq.onsuccess = () => {
        const rows = allReq.result as ChatConversationSummary[];
        let entry: ChatConversation;
        try {
          const input = change(currentReq.result);
          if (!input) return;
          entry = prepareEntry(input, limitBytes);
        } catch (error) {
          txError = error instanceof Error ? error : new Error('保存对话失败。');
          tx.abort();
          return;
        }
        const existing = rows.filter((item) => item.id !== id);
        let totalBytes = existing.reduce((sum, item) => sum + (item.size || 0), 0) + entry.size;
        let evictedCount = 0;

        if (totalBytes > limitBytes) {
          const candidates = existing.filter((item) => !item.pinned).sort((a, b) => a.accessedAt - b.accessedAt);
          for (const candidate of candidates) {
            if (totalBytes <= limitBytes) break;
            totalBytes -= candidate.size || 0;
            store.delete(candidate.id);
            summaries.delete(candidate.id);
            evictedCount++;
          }
          if (totalBytes > limitBytes) {
            txError = new Error('已置顶对话占用空间已达存储上限，请取消部分置顶或清理旧对话后重试。');
            tx.abort();
            return;
          }
        }

        store.put(entry);
        summaries.put(toSummary(entry));
        const remainingCount = existing.length - evictedCount + 1;
        result = {
          conversation: entry,
          evictedCount,
          stats: {
            totalBytes,
            limitBytes,
            nearLimit: totalBytes / limitBytes >= LIMITS.chatStorageWarnRatio,
            conversationCount: remainingCount,
          },
        };
      };

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(txError ?? tx.error ?? new Error('保存对话失败。'));
      tx.onabort = () => reject(txError ?? tx.error ?? new Error('保存对话失败。'));
    });
  } finally {
    db.close();
  }
}

export async function saveConversation(input: ConversationInput, limitBytes = DEFAULT_CHAT_LIMIT_BYTES) {
  const saved = await writeConversation(input.id, () => input, limitBytes);
  if (!saved) throw new Error('保存对话失败。');
  return saved;
}

export function updateConversation(
  id: string,
  change: (current: ChatConversation) => ConversationInput,
  limitBytes = DEFAULT_CHAT_LIMIT_BYTES,
) {
  return writeConversation(id, (current) => current && change(current), limitBytes);
}

export async function getConversation(id: string): Promise<ChatConversation | undefined> {
  const db = await openChatDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, SUMMARIES], 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.get(id);
      let found: ChatConversation | undefined;
      req.onsuccess = () => {
        found = req.result as ChatConversation | undefined;
        if (found) {
          found = { ...found, accessedAt: Date.now() };
          store.put(found);
          tx.objectStore(SUMMARIES).put(toSummary(found));
        }
      };
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listConversations(
  limitBytes = DEFAULT_CHAT_LIMIT_BYTES,
): Promise<{ conversations: ChatConversationSummary[]; stats: ChatStorageStats }> {
  const db = await openChatDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SUMMARIES, 'readonly');
      const req = tx.objectStore(SUMMARIES).getAll();
      req.onsuccess = () => {
        const rows = (req.result as ChatConversationSummary[]) ?? [];
        const totalBytes = rows.reduce((sum, item) => sum + (item.size || 0), 0);
        const conversations = rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
        resolve({
          conversations,
          stats: {
            totalBytes,
            limitBytes,
            nearLimit: totalBytes / limitBytes >= LIMITS.chatStorageWarnRatio,
            conversationCount: rows.length,
          },
        });
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function updateConversationMeta(
  id: string,
  patch: { title?: string; pinned?: boolean },
  limitBytes = DEFAULT_CHAT_LIMIT_BYTES,
): Promise<ChatConversation | undefined> {
  const updated = await updateConversation(
    id,
    (existing) => ({
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim() || existing.title } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      updatedAt: Date.now(),
      accessedAt: Date.now(),
    }),
    limitBytes,
  );
  return updated?.conversation;
}

export async function deleteConversation(id: string): Promise<void> {
  const db = await openChatDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, SUMMARIES], 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.objectStore(SUMMARIES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearDomainConversations(domain: string): Promise<number> {
  const target = domain.trim().toLowerCase() || UNKNOWN_CHAT_DOMAIN;
  const db = await openChatDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction([STORE, SUMMARIES], 'readwrite');
      const store = tx.objectStore(STORE);
      const summaries = tx.objectStore(SUMMARIES);
      const cursorReq = summaries.index('domain').openKeyCursor(target);
      let deleted = 0;
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        summaries.delete(cursor.primaryKey);
        deleted++;
        cursor.continue();
      };
      tx.oncomplete = () => resolve(deleted);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearAllConversations(): Promise<void> {
  const db = await openChatDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE, SUMMARIES], 'readwrite');
      tx.objectStore(STORE).clear();
      tx.objectStore(SUMMARIES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function deriveConversationTitle(messages: ChatMessage[], fallbackTitle = '新对话'): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim());
  if (!firstUser) return fallbackTitle;
  const singleLine = firstUser.content.replace(/\s+/g, ' ').trim();
  return singleLine.length > 36 ? `${singleLine.slice(0, 36)}…` : singleLine;
}
