import {
  cancelChatRun,
  getActiveRunForConversation,
  getChatRunSnapshot,
  onChatEvent,
  startChatRun,
} from '@/src/core/chat-runner';
import { settingsSchema } from '@/src/services/config';
import type { ChatPageContext, DomToolRequest, DomToolResult } from '@/src/shared/chat-types';
import { listenForMessage } from '@/src/shared/messages';

// Keep the worker on the extension origin even when WXT serves this page's scripts from localhost.
const worker = new Worker(browser.runtime.getURL('/translation-worker.js'), { type: 'module' });
let nextId = 0;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

worker.addEventListener(
  'message',
  (event: MessageEvent<{ requestId?: number; result?: unknown; error?: string; type?: string; event?: unknown }>) => {
    if (event.data?.type === 'task-event') {
      void browser.runtime.sendMessage({ type: 'task-event', event: event.data.event }).catch(() => {});
      return;
    }
    if (event.data?.requestId === undefined) return;
    const request = pending.get(event.data.requestId);
    if (!request) return;
    pending.delete(event.data.requestId);
    if (event.data.error) request.reject(new Error(event.data.error));
    else request.resolve(event.data.result);
  },
);

worker.addEventListener('error', () => {
  for (const request of pending.values()) request.reject(new Error('翻译后台已中断，请重新翻译。'));
  pending.clear();
});

onChatEvent((event) => {
  void browser.runtime.sendMessage({ type: 'chat-event', event }).catch(() => {});
});

listenForMessage((message) => {
  if (typeof message !== 'object' || message === null || !('target' in message)) return;

  if (message.target === 'translation-worker') {
    return new Promise((resolve, reject) => {
      const requestId = ++nextId;
      pending.set(requestId, { resolve, reject });
      worker.postMessage({ ...message, requestId });
    });
  }

  if (message.target === 'chat-worker') {
    const msg = message as Record<string, unknown>;
    if (msg.type === 'chat-start') {
      return (async () => {
        const tabId = typeof msg.tabId === 'number' ? msg.tabId : undefined;
        const pageContext = msg.pageContext as ChatPageContext;
        const result = await startChatRun({
          conversationId: typeof msg.conversationId === 'string' ? msg.conversationId : undefined,
          pageContext,
          userText: String(msg.userText ?? ''),
          settings: settingsSchema.parse(msg.settings),
          execDomTool: async (request: DomToolRequest): Promise<DomToolResult> => {
            if (tabId === undefined) {
              return {
                ok: false,
                content: '未关联活动标签页，无法读取页面 DOM。',
                summary: '无活动标签页',
                error: '未关联活动标签页',
              };
            }
            const res = (await browser.runtime.sendMessage({
              type: 'chat-relay-dom-tool',
              tabId,
              documentId: msg.documentId,
              pageUrl: pageContext.url,
              request,
            })) as DomToolResult | undefined;
            if (res && typeof res.content === 'string') return res;
            return { ok: false, content: '读取网页 DOM 失败。', summary: '读取失败', error: '读取网页 DOM 失败。' };
          },
        });
        return { ok: true, ...result };
      })();
    }
    if (msg.type === 'chat-status' && typeof msg.runId === 'string') {
      return Promise.resolve(getChatRunSnapshot(msg.runId) ?? null);
    }
    if (msg.type === 'chat-active-for-conversation' && typeof msg.conversationId === 'string') {
      return Promise.resolve(getActiveRunForConversation(msg.conversationId) ?? null);
    }
    if (msg.type === 'chat-cancel' && typeof msg.runId === 'string') {
      return Promise.resolve(cancelChatRun(msg.runId));
    }
  }
});
