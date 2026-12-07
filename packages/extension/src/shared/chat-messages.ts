import type { AGUIEvent } from '@ag-ui/core';
import { applyAguiEvent, createInitialChatSnapshot } from './chat-agui';
import type {
  ChatConversation,
  ChatConversationSummary,
  ChatPageContext,
  ChatPushEvent,
  ChatRunSnapshot,
  ChatStorageStats,
} from '@/src/shared/chat-types';
import { CHAT_STREAM_PORT_NAME, TIMINGS } from '@/src/shared/constants';
import { messageErrorText } from '@/src/shared/messages';

const TERMINAL_STATUSES = new Set<ChatRunSnapshot['status']>(['completed', 'failed', 'cancelled']);

async function sendChatRequest<T>(payload: Record<string, unknown>): Promise<T> {
  const response = (await browser.runtime.sendMessage(payload)) as (T & { ok?: boolean; error?: string }) | undefined;
  if (!response || response.ok === false) {
    throw new Error(response?.error || '操作失败，请重试。');
  }
  return response;
}

export function fetchChatList(): Promise<{ conversations: ChatConversationSummary[]; stats: ChatStorageStats }> {
  return sendChatRequest({ type: 'chat-list' });
}

export async function fetchChatConversation(id: string): Promise<ChatConversation | null> {
  const res = await sendChatRequest<{ conversation: ChatConversation | null }>({ type: 'chat-get', id });
  return res.conversation;
}

export async function updateChatConversationMeta(
  id: string,
  patch: { title?: string; pinned?: boolean },
): Promise<ChatConversation | null> {
  const res = await sendChatRequest<{ conversation: ChatConversation | null }>({
    type: 'chat-update-meta',
    id,
    patch,
  });
  return res.conversation;
}

export async function deleteChatConversation(id: string): Promise<void> {
  await sendChatRequest({ type: 'chat-delete', id });
}

export async function clearChatDomain(domain: string): Promise<number> {
  const res = await sendChatRequest<{ deleted: number }>({ type: 'chat-clear-domain', domain });
  return res.deleted;
}

export async function clearAllChat(): Promise<void> {
  await sendChatRequest({ type: 'chat-clear-all' });
}

export async function fetchActiveChatRun(conversationId: string): Promise<ChatRunSnapshot | null> {
  const res = await sendChatRequest<{ snapshot: ChatRunSnapshot | null }>({
    type: 'chat-active-for-conversation',
    conversationId,
  });
  return res.snapshot;
}

export function startChatMessage(params: {
  conversationId?: string;
  pageContext: ChatPageContext;
  userText: string;
}): Promise<{ runId: string; conversationId: string; conversation: ChatConversation }> {
  return sendChatRequest({ type: 'chat-start', ...params });
}

export async function cancelChatMessage(runId: string): Promise<void> {
  await sendChatRequest({ type: 'chat-cancel', runId });
}

export interface ChatSubscriptionHandlers {
  onSnapshot: (snapshot: ChatRunSnapshot) => void;
  onEvent?: (event: AGUIEvent) => void;
  onMissing?: () => void;
  onError?: (error: Error) => void;
}

export function subscribeChatRun(
  runId: string,
  handlers: ChatSubscriptionHandlers,
  initial?: { conversationId: string; assistantMessageId: string },
): () => void {
  let closed = false;
  let terminal = false;
  let reconnects = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let port: ReturnType<typeof browser.runtime.connect> | undefined;
  let localSnapshot: ChatRunSnapshot | null = initial
    ? createInitialChatSnapshot(runId, initial.conversationId, initial.assistantMessageId)
    : null;

  const cleanupPort = () => {
    if (!port) return;
    try {
      port.disconnect();
    } catch {
      /* ignore */
    }
    port = undefined;
  };

  const connect = () => {
    if (closed || terminal) return;
    let nextPort: ReturnType<typeof browser.runtime.connect>;
    try {
      nextPort = browser.runtime.connect({ name: CHAT_STREAM_PORT_NAME });
    } catch (error) {
      handlers.onError?.(new Error(messageErrorText(error, '与聊天后台的连接已断开，请重试。')));
      return;
    }
    port = nextPort;

    nextPort.onMessage.addListener((raw: unknown) => {
      if (closed || port !== nextPort || typeof raw !== 'object' || raw === null) return;
      const envelope = raw as ChatPushEvent;
      if (envelope.runId !== runId) return;
      reconnects = 0;

      if (envelope.kind === 'ag-ui-snapshot') {
        localSnapshot = envelope.snapshot;
        handlers.onSnapshot(localSnapshot);
        if (TERMINAL_STATUSES.has(localSnapshot.status)) {
          terminal = true;
          cleanupPort();
        }
        return;
      }

      if (envelope.kind === 'ag-ui-event') {
        handlers.onEvent?.(envelope.event);
        if (localSnapshot) {
          localSnapshot = applyAguiEvent(localSnapshot, envelope.event);
          handlers.onSnapshot(localSnapshot);
          if (TERMINAL_STATUSES.has(localSnapshot.status)) {
            terminal = true;
            cleanupPort();
          }
        }
        return;
      }

      if (envelope.kind === 'ag-ui-missing') {
        terminal = true;
        cleanupPort();
        handlers.onMissing?.();
      }
    });

    nextPort.onDisconnect.addListener(() => {
      if (port === nextPort) port = undefined;
      if (closed || terminal) return;
      if (reconnects >= TIMINGS.maxStreamReconnects) {
        handlers.onError?.(new Error('聊天连接已断开，请重试。'));
        return;
      }
      reconnects++;
      timer = setTimeout(() => {
        timer = undefined;
        connect();
      }, TIMINGS.streamReconnectDelayMs);
    });

    try {
      nextPort.postMessage({ type: 'subscribe-chat', runId });
    } catch (error) {
      cleanupPort();
      handlers.onError?.(new Error(messageErrorText(error, '与聊天后台的连接已断开，请重试。')));
    }
  };

  connect();
  return () => {
    closed = true;
    if (timer !== undefined) clearTimeout(timer);
    cleanupPort();
  };
}
