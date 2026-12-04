import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('renders GFM tables, task lists, a navigable outline and highlighted code', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Node', dom.window.Node);
  vi.stubGlobal('Element', dom.window.Element);
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  const translated =
    '# Heading\n\n- [x] Done\n\n| Name | Value |\n| --- | --- |\n| A | 1 |\n\n```js\nconst name = "Ada";\n```';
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
                  snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': translated }, failed: [] },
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
  await vi.waitFor(() => expect(shadow.querySelector('article h1')?.textContent).toBe('Heading'));
  expect(shadow.querySelector('article table td')?.textContent).toBe('A');
  expect(shadow.querySelector('article input[type="checkbox"]')?.hasAttribute('disabled')).toBe(true);
  expect(shadow.querySelector('article pre code .hljs-keyword')?.textContent).toBe('const');
  expect(Array.from(shadow.querySelectorAll('button')).some((button) => button.textContent === '复制代码')).toBe(true);
  expect(shadow.querySelector('nav button')?.textContent).toBe('Heading');
  Array.from(shadow.querySelectorAll('button'))
    .find((button) => button.textContent === '关闭')!
    .click();
});
