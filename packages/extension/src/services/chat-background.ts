import {
  clearAllConversations,
  clearDomainConversations,
  deleteConversation,
  getConversation,
  listConversations,
  updateConversationMeta,
} from '@/src/services/chat-store';
import { changeSettings, pageChatPreferenceSchema, readSettings } from '@/src/services/config';
import type { ChatPushEvent, ChatRunSnapshot, DomToolRequest, DomToolResult } from '@/src/shared/chat-types';
import { CHAT_STREAM_PORT_NAME } from '@/src/shared/constants';
import { messageErrorText, type ExtensionMessageSender } from '@/src/shared/messages';

type ChatPort = ReturnType<typeof browser.runtime.connect>;

export interface ChatBackgroundDeps {
  ensureOffscreen: () => Promise<void>;
  hasOffscreen: () => Promise<boolean>;
}

export function createChatBackground(deps: ChatBackgroundDeps) {
  const chatPorts = new Map<string, Set<ChatPort>>();

  const broadcastEvent = (event: ChatPushEvent) => {
    const subscribers = chatPorts.get(event.runId);
    if (!subscribers) return;
    for (const port of [...subscribers]) {
      try {
        port.postMessage(event);
      } catch {
        subscribers.delete(port);
      }
    }
    if (!subscribers.size) chatPorts.delete(event.runId);
  };

  const handleConnect = (port: ChatPort): boolean => {
    if (port.name !== CHAT_STREAM_PORT_NAME) return false;
    let subscribedRunId: string | null = null;
    let disconnected = false;

    const unsubscribe = () => {
      if (!subscribedRunId) return;
      const set = chatPorts.get(subscribedRunId);
      set?.delete(port);
      if (set && !set.size) chatPorts.delete(subscribedRunId);
      subscribedRunId = null;
    };

    port.onDisconnect.addListener(() => {
      disconnected = true;
      unsubscribe();
    });

    port.onMessage.addListener((raw: unknown) => {
      if (typeof raw !== 'object' || raw === null || !('type' in raw) || !('runId' in raw)) return;
      const msg = raw as { type: string; runId: string };
      if (typeof msg.runId !== 'string') return;

      if (msg.type === 'subscribe-chat') {
        unsubscribe();
        subscribedRunId = msg.runId;
        let set = chatPorts.get(msg.runId);
        if (!set) {
          set = new Set();
          chatPorts.set(msg.runId, set);
        }
        set.add(port);
        void (async () => {
          try {
            const snapshot = (await deps.hasOffscreen())
              ? ((await browser.runtime.sendMessage({
                  target: 'chat-worker',
                  type: 'chat-status',
                  runId: msg.runId,
                })) as ChatRunSnapshot | null | undefined)
              : null;
            if (disconnected || subscribedRunId !== msg.runId) return;
            if (snapshot) {
              port.postMessage({ kind: 'ag-ui-snapshot', runId: msg.runId, snapshot } satisfies ChatPushEvent);
            } else {
              port.postMessage({ kind: 'ag-ui-missing', runId: msg.runId } satisfies ChatPushEvent);
            }
          } catch {
            if (disconnected || subscribedRunId !== msg.runId) return;
            unsubscribe();
            port.disconnect();
          }
        })();
      }
    });
    return true;
  };

  const openDrawerInTab = async (tabId: number): Promise<{ ok: boolean; error?: string }> => {
    try {
      await browser.scripting.executeScript({ target: { tabId }, files: ['/chat-drawer.js'] });
      const response = await browser.tabs.sendMessage(tabId, { type: 'open-chat-drawer' });
      if (!response?.ok) throw new Error(response?.error || '聊天抽屉未响应，请刷新页面后重试。');
      return { ok: true };
    } catch (error) {
      return { ok: false, error: messageErrorText(error, '当前页面不支持打开 AI 聊天抽屉。') };
    }
  };

  const handleMessage = (
    message: Record<string, unknown>,
    sender?: ExtensionMessageSender,
  ): Promise<unknown> | undefined => {
    if (message.target === 'chat-worker') return;
    const type = message.type;

    if (type === 'chat-event' && typeof message.event === 'object' && message.event !== null) {
      broadcastEvent(message.event as ChatPushEvent);
      return Promise.resolve({ ok: true });
    }

    if (type === 'chat-open-drawer') {
      const tabId = typeof message.tabId === 'number' ? message.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') return Promise.resolve({ ok: false, error: '无法定位当前标签页。' });
      return openDrawerInTab(tabId);
    }

    if (type === 'chat-open-options') {
      const hash = typeof message.hash === 'string' ? message.hash : '/providers';
      return browser.tabs.create({ url: browser.runtime.getURL(`/options.html#${hash}`) }).then(() => ({ ok: true }));
    }

    if (type === 'chat-save-preference') {
      const parsed = pageChatPreferenceSchema.safeParse(message.preference);
      if (!parsed.success) return Promise.resolve({ ok: false, error: '聊天设置无效。' });
      const preference = parsed.data;
      return changeSettings((settings) => {
        const patch =
          'hideDomain' in preference
            ? { hiddenDomains: [...new Set([...settings.chatSettings.hiddenDomains, preference.hideDomain])] }
            : preference;
        return { ...settings, chatSettings: { ...settings.chatSettings, ...patch } };
      }).then(() => ({ ok: true }));
    }

    if (type === 'chat-list') {
      return listConversations().then((data) => ({ ok: true, ...data }));
    }

    if (type === 'chat-get' && typeof message.id === 'string') {
      return getConversation(message.id).then((conversation) => ({ ok: true, conversation: conversation ?? null }));
    }

    if (type === 'chat-update-meta' && typeof message.id === 'string') {
      const patch = (message.patch ?? {}) as { title?: string; pinned?: boolean; profileId?: string };
      return updateConversationMeta(message.id, patch).then((conversation) => ({
        ok: true,
        conversation: conversation ?? null,
      }));
    }

    if (type === 'chat-delete' && typeof message.id === 'string') {
      return deleteConversation(message.id).then(() => ({ ok: true }));
    }

    if (type === 'chat-clear-domain' && typeof message.domain === 'string') {
      return clearDomainConversations(message.domain).then((deleted) => ({ ok: true, deleted }));
    }

    if (type === 'chat-clear-all') {
      return clearAllConversations().then(() => ({ ok: true }));
    }

    if (type === 'chat-active-for-conversation' && typeof message.conversationId === 'string') {
      return (async () => {
        if (!(await deps.hasOffscreen())) return { ok: true, snapshot: null };
        const snapshot = await browser.runtime.sendMessage({
          target: 'chat-worker',
          type: 'chat-active-for-conversation',
          conversationId: message.conversationId,
        });
        return { ok: true, snapshot: snapshot ?? null };
      })();
    }

    if (type === 'chat-start') {
      return (async () => {
        try {
          const settings = await readSettings();
          await deps.ensureOffscreen();
          const tabId = sender?.tab?.id;
          return await browser.runtime.sendMessage({
            target: 'chat-worker',
            type: 'chat-start',
            tabId,
            documentId: sender?.documentId,
            conversationId: message.conversationId,
            pageContext: message.pageContext,
            userText: message.userText,
            profileId: message.profileId,
            settings,
          });
        } catch (error) {
          return { ok: false, error: messageErrorText(error, '无法发送聊天消息。') };
        }
      })();
    }

    if (type === 'chat-cancel' && typeof message.runId === 'string') {
      return (async () => {
        if (!(await deps.hasOffscreen())) return { ok: true, cancelled: false };
        const cancelled = await browser.runtime.sendMessage({
          target: 'chat-worker',
          type: 'chat-cancel',
          runId: message.runId,
        });
        return { ok: true, cancelled: Boolean(cancelled) };
      })();
    }

    if (type === 'chat-relay-dom-tool' && typeof message.tabId === 'number') {
      return (async (): Promise<DomToolResult> => {
        const request = message.request as DomToolRequest;
        try {
          if (typeof message.documentId !== 'string' || !message.documentId || typeof message.pageUrl !== 'string') {
            throw new Error('无法定位发起提问的网页。');
          }
          const res = (await browser.tabs.sendMessage(
            message.tabId as number,
            {
              type: 'chat-exec-dom-tool',
              pageUrl: message.pageUrl,
              request,
            },
            { documentId: message.documentId },
          )) as DomToolResult | undefined;
          if (res && typeof res.content === 'string') return res;
          throw new Error('目标标签页未返回有效的 DOM 工具结果。');
        } catch (error) {
          const msg = messageErrorText(error, '无法读取当前标签页 DOM，请确认页面仍处于打开状态。');
          return { ok: false, content: msg, summary: '读取页面失败', error: msg };
        }
      })();
    }

    return undefined;
  };

  return { handleConnect, handleMessage, openDrawerInTab };
}
