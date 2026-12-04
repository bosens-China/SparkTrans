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
listenForMessage((message) => {
  if (
    typeof message !== 'object' ||
    message === null ||
    !('target' in message) ||
    message.target !== 'translation-worker'
  )
    return;
  return new Promise((resolve, reject) => {
    const requestId = ++nextId;
    pending.set(requestId, { resolve, reject });
    worker.postMessage({ ...message, requestId });
  });
});
