import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('sanitizes scripts, event handlers and dangerous URLs before rendering', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Node', dom.window.Node);
  vi.stubGlobal('Element', dom.window.Element);
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  const unsafe =
    '# Title\n\n<img src="x" onerror="window.pwned=1">\n\n[bad](javascript:alert(1))\n\n<script>window.pwned=1</script>\n\n$<img src=x onerror=window.pwned=1>$\n\n> [!NOTE]\n> <img src=x onerror=window.pwned=1>\n\nRef[^sec]\n\n[^sec]: <script>window.pwned=1</script>';
  vi.stubGlobal('browser', {
    runtime: {
      sendMessage: vi.fn(async (message: { type: string }) =>
        message.type === 'start-task' ? { ok: true, id: 'x' } : null,
      ),
      connect: vi.fn(() => {
        const listeners: Array<(msg: unknown) => void> = [];
        return {
          name: 'sparktrans-task-stream',
          onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
          onDisconnect: { addListener: vi.fn() },
          disconnect: vi.fn(),
          postMessage: vi.fn((msg: { type?: string; id?: string }) => {
            if (msg.type !== 'subscribe-task') return;
            queueMicrotask(() => {
              listeners.forEach((fn) =>
                fn({
                  type: 'TASK_SNAPSHOT',
                  taskId: msg.id,
                  snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': unsafe }, failed: [] },
                }),
              );
            });
          }),
        };
      }),
    },
  });
  const { openReader } = await import('@/src/dom/reader');
  await openReader(dom.window.document, 'Title', 'original');
  const shadow = dom.window.document.documentElement.lastElementChild!.shadowRoot!;
  await vi.waitFor(() => expect(shadow.querySelector('article h1')?.textContent).toBe('Title'));
  expect(shadow.querySelector('script')).toBeNull();
  expect(shadow.querySelector('img')?.hasAttribute('onerror')).toBe(false);
  expect(shadow.querySelector('a')?.hasAttribute('href')).toBe(false);
  expect((dom.window as unknown as { pwned?: boolean }).pwned).toBeUndefined();
  (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
});
