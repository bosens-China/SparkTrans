import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllConversations,
  clearDomainConversations,
  deleteConversation,
  getConversation,
  listConversations,
  saveConversation,
  updateConversationMeta,
} from '@/src/services/chat-store';
import type { ChatConversation } from '@/src/shared/chat-types';

function makeConv(overrides: Partial<Omit<ChatConversation, 'size'>> = {}): Omit<ChatConversation, 'size'> {
  const now = Date.now();
  return {
    id: overrides.id ?? crypto.randomUUID(),
    domain: overrides.domain ?? 'example.com',
    url: overrides.url ?? 'https://example.com/docs/a?utm_source=x#top',
    title: overrides.title ?? '测试对话',
    pinned: overrides.pinned ?? false,
    messages: overrides.messages ?? [
      { id: 'm1', role: 'user', content: '你好', createdAt: now },
      { id: 'm2', role: 'assistant', content: '你好！有什么可以帮你的？', createdAt: now + 1 },
    ],
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    accessedAt: overrides.accessedAt ?? now,
    ...(overrides.pageMarkdown ? { pageMarkdown: overrides.pageMarkdown } : {}),
  };
}

describe('chat-store', () => {
  beforeEach(async () => {
    await clearAllConversations();
  });

  it('indexes existing version-one conversations without changing their messages', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
      const old = { ...makeConv({ id: 'legacy' }), size: 555 };
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('sparktrans_chat', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('conversations', { keyPath: 'id' }).put(old);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
      });
      const list = await listConversations();
      expect(list.stats.totalBytes).toBe(old.size);
      expect(list.conversations[0]).toMatchObject({ id: old.id, preview: old.messages.at(-1)!.content });
      expect((await getConversation(old.id))?.messages).toEqual(old.messages);
      await clearDomainConversations(old.domain);
      expect((await listConversations()).stats.totalBytes).toBe(0);
      expect(await getConversation(old.id)).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('normalizes URLs, stores conversations in IndexedDB, and sorts pinned before recent', async () => {
    await saveConversation(
      makeConv({
        id: 'c1',
        url: 'https://example.com/docs/a?utm_source=news&tab=1#section',
        title: '普通较新',
        updatedAt: 200,
      }),
    );
    await saveConversation(
      makeConv({
        id: 'c2',
        url: 'https://example.com/docs/b',
        title: '置顶较旧',
        pinned: true,
        updatedAt: 100,
      }),
    );

    const { conversations, stats } = await listConversations();
    expect(stats.conversationCount).toBe(2);
    expect(conversations.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(conversations[1]?.url).toBe('https://example.com/docs/a?tab=1');
    expect(conversations[1]?.domain).toBe('example.com');

    const loaded = await getConversation('c1');
    expect(loaded?.messages).toHaveLength(2);
  });

  it('evicts oldest unpinned conversations on LRU quota overflow while protecting pinned ones', async () => {
    const first = await saveConversation(
      makeConv({
        id: 'pinned-old',
        title: '重要置顶',
        pinned: true,
        accessedAt: 10,
        messages: [{ id: 'm1', role: 'user', content: 'a'.repeat(300), createdAt: 10 }],
      }),
      2000,
    );
    const second = await saveConversation(
      makeConv({
        id: 'unpinned-old',
        title: '最旧普通',
        pinned: false,
        accessedAt: 20,
        messages: [{ id: 'm2', role: 'user', content: 'b'.repeat(300), createdAt: 20 }],
      }),
      2000,
    );
    const limit = first.conversation.size + second.conversation.size + 50;

    const third = await saveConversation(
      makeConv({
        id: 'newest',
        title: '最新普通',
        pinned: false,
        accessedAt: 30,
        messages: [{ id: 'm3', role: 'user', content: 'c'.repeat(300), createdAt: 30 }],
      }),
      limit,
    );

    expect(third.evictedCount).toBe(1);
    expect(third.stats.nearLimit).toBe(true);
    const { conversations } = await listConversations(limit);
    expect(conversations.map((c) => c.id)).toEqual(['pinned-old', 'newest']);
  });

  it('rejects a single oversized conversation or when pinned entries fill the quota', async () => {
    await expect(
      saveConversation(
        makeConv({
          id: 'huge',
          messages: [{ id: 'm1', role: 'user', content: 'x'.repeat(1000), createdAt: 1 }],
        }),
        400,
      ),
    ).rejects.toThrow('超过存储上限');

    const pinned = await saveConversation(
      makeConv({
        id: 'p1',
        pinned: true,
        messages: [{ id: 'm1', role: 'user', content: 'y'.repeat(300), createdAt: 1 }],
      }),
      1000,
    );
    await expect(
      saveConversation(
        makeConv({
          id: 'p2',
          messages: [{ id: 'm2', role: 'user', content: 'z'.repeat(300), createdAt: 2 }],
        }),
        pinned.conversation.size + 100,
      ),
    ).rejects.toThrow('已置顶对话');
  });

  it('supports meta update, single deletion, and domain clearing', async () => {
    await saveConversation(makeConv({ id: 'a1', domain: 'a.com', url: 'https://a.com/1' }));
    await saveConversation(makeConv({ id: 'a2', domain: 'a.com', url: 'https://a.com/2' }));
    await saveConversation(makeConv({ id: 'b1', domain: 'b.com', url: 'https://b.com/1' }));

    const renamed = await updateConversationMeta('b1', { title: '重命名标题', pinned: true });
    expect(renamed?.title).toBe('重命名标题');
    expect(renamed?.pinned).toBe(true);

    const deletedCount = await clearDomainConversations('a.com');
    expect(deletedCount).toBe(2);

    await deleteConversation('b1');
    const { conversations } = await listConversations();
    expect(conversations).toHaveLength(0);
  });
});
