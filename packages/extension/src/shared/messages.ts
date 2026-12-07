import { TASK_STREAM_PORT_NAME, TIMINGS } from './constants';
import type { TaskDeltaEvent, TaskPushEvent, TranslationProgress } from './types';

export const EXPIRED_TASK_RESPONSE = { ok: false, code: 'TASK_EXPIRED', error: '任务已过期，请重新翻译。' } as const;

export function messageErrorText(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  if (
    /message (?:channel|port) closed|receiving end does not exist|extension context invalidated/i.test(error.message)
  ) {
    return '与翻译扩展的连接已断开，请刷新网页后重试。';
  }
  return error.message;
}

export interface ExtensionMessageSender {
  tab?: { id?: number };
  documentId?: string;
}

export function listenForMessage(
  handle: (message: unknown, sender?: ExtensionMessageSender) => Promise<unknown> | undefined,
): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const response = handle(message, sender);
    if (!response) return;
    void response.then(sendResponse, (error: unknown) => {
      sendResponse({ ok: false, error: messageErrorText(error, '扩展操作失败，请重试。') });
    });
    // Older Chrome versions require the callback to keep the message channel open.
    return true;
  });
}

export async function sendTaskControl(type: 'task-status' | 'cancel-task' | 'stop-task', id: string): Promise<unknown> {
  const response = await browser.runtime.sendMessage({ type, id });
  if (response?.ok === false) throw new Error(response.error);
  return response;
}

const TERMINAL_TASK_STATUSES = new Set<TranslationProgress['status']>([
  'completed',
  'partial_failed',
  'failed',
  'cancelled',
]);

export interface TaskSubscriptionHandlers {
  onSnapshot: (snapshot: TranslationProgress) => void;
  onDelta: (delta: TaskDeltaEvent) => void;
  onReconnecting?: () => void;
  onMissing?: () => void;
  onError?: (error: Error) => void;
}

export type TaskSubscription = (() => void) & {
  stop: () => void;
};

export function subscribeTask(taskId: string, handlers: TaskSubscriptionHandlers): TaskSubscription {
  let closed = false;
  let terminal = false;
  let reconnects = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let port: ReturnType<typeof browser.runtime.connect> | undefined;

  const cleanupPort = () => {
    if (!port) return;
    try {
      port.disconnect();
    } catch {
      /* ignore already-disconnected port */
    }
    port = undefined;
  };

  const unsubscribe: TaskSubscription = Object.assign(
    () => {
      closed = true;
      if (reconnectTimer !== undefined) {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      cleanupPort();
    },
    {
      stop: () => {
        closed = true;
        if (reconnectTimer !== undefined) {
          clearTimeout(reconnectTimer);
          reconnectTimer = undefined;
        }
        const activePort = port;
        port = undefined;
        if (activePort) {
          try {
            activePort.postMessage({ type: 'stop-task', id: taskId });
          } catch {
            void sendTaskControl('stop-task', taskId).catch(() => {});
          }
          try {
            activePort.disconnect();
          } catch {
            /* ignore already-disconnected port */
          }
        } else if (!terminal) {
          void sendTaskControl('stop-task', taskId).catch(() => {});
        }
      },
    },
  );

  const connect = () => {
    if (closed || terminal) return;
    let nextPort: ReturnType<typeof browser.runtime.connect>;
    try {
      nextPort = browser.runtime.connect({ name: TASK_STREAM_PORT_NAME });
    } catch (error) {
      handlers.onError?.(new Error(messageErrorText(error, '与翻译扩展的连接已断开，请刷新网页后重试。')));
      return;
    }
    port = nextPort;

    nextPort.onMessage.addListener((raw: unknown) => {
      if (closed || port !== nextPort) return;
      if (typeof raw !== 'object' || raw === null || !('type' in raw)) return;
      const event = raw as TaskPushEvent;
      if (event.taskId !== taskId) return;
      reconnects = 0;

      if (event.type === 'TASK_SNAPSHOT') {
        handlers.onSnapshot(event.snapshot);
        if (TERMINAL_TASK_STATUSES.has(event.snapshot.status)) {
          terminal = true;
          cleanupPort();
        }
        return;
      }

      if (event.type === 'TASK_DELTA') {
        handlers.onDelta(event);
        if (TERMINAL_TASK_STATUSES.has(event.status)) {
          terminal = true;
          cleanupPort();
        }
        return;
      }

      if (event.type === 'TASK_MISSING') {
        terminal = true;
        cleanupPort();
        if (handlers.onMissing) handlers.onMissing();
        else handlers.onError?.(new Error('翻译任务已中断，请重试。'));
      }
    });

    nextPort.onDisconnect.addListener(() => {
      if (port === nextPort) port = undefined;
      if (closed || terminal) return;
      if (reconnects >= TIMINGS.maxStreamReconnects) {
        handlers.onError?.(new Error('翻译连接已断开，请重试。'));
        return;
      }
      reconnects++;
      handlers.onReconnecting?.();
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        connect();
      }, TIMINGS.streamReconnectDelayMs);
    });

    try {
      nextPort.postMessage({ type: 'subscribe-task', id: taskId });
    } catch (error) {
      if (port === nextPort) port = undefined;
      try {
        nextPort.disconnect();
      } catch {
        /* ignore */
      }
      handlers.onError?.(new Error(messageErrorText(error, '与翻译扩展的连接已断开，请刷新网页后重试。')));
    }
  };

  connect();
  return unsubscribe;
}
