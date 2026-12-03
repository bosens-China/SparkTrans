const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let nextId = 0;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
worker.addEventListener('message', (event: MessageEvent<{ requestId: number; result?: unknown; error?: string }>) => {
  const request = pending.get(event.data.requestId);
  if (!request) return;
  pending.delete(event.data.requestId);
  if (event.data.error) request.reject(new Error(event.data.error));
  else request.resolve(event.data.result);
});
worker.addEventListener('error', () => {
  for (const request of pending.values()) request.reject(new Error('翻译后台已中断，请重新翻译。'));
  pending.clear();
});
browser.runtime.onMessage.addListener((message: unknown) => {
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
