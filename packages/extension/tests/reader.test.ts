import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
vi.mock('marked', () => ({ marked: { parse: async (text: string) => `<p>${text}</p>` } }));
import { openReader } from '@/src/dom/reader';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('reader controls', () => {
  it('switches between translation and original views, uses github-markdown-css & hljs styles, and can force a new translation', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    const sendMessage = vi.fn(async (message: { type: string }) =>
      message.type === 'start-task' ? { ok: true, id: 'task' } : null,
    );
    const connect = vi.fn(() => {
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
                snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '译文' }, failed: [] },
              }),
            );
          });
        }),
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
    await openReader(document, 'Title', 'Original');
    await vi.waitFor(() =>
      expect(document.documentElement.lastElementChild?.shadowRoot?.querySelector('article')?.textContent).toBe('译文'),
    );
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    const article = shadow.querySelector('article')!;
    expect(article.classList.contains('markdown-body')).toBe(true);

    const overlay = shadow.querySelector('.overlay') as HTMLElement;
    expect(overlay.dataset.theme).toBe('light');

    const themeSelect = shadow.querySelector('select[aria-label="阅读主题"]') as HTMLSelectElement;
    expect(themeSelect.value).toBe('auto');
    themeSelect.value = 'dark';
    themeSelect.dispatchEvent(new dom.window.Event('change'));
    expect(overlay.dataset.theme).toBe('dark');
    themeSelect.value = 'light';
    themeSelect.dispatchEvent(new dom.window.Event('change'));
    expect(overlay.dataset.theme).toBe('light');
    themeSelect.value = 'auto';
    themeSelect.dispatchEvent(new dom.window.Event('change'));
    expect(overlay.dataset.theme).toBe('light');

    const viewButtons = Array.from(shadow.querySelectorAll('.view-switch button')) as HTMLButtonElement[];
    expect(viewButtons.map((b) => b.textContent)).toEqual(['译文', '原文']);
    expect(viewButtons[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(viewButtons[1]?.getAttribute('aria-pressed')).toBe('false');

    const allButtons = Array.from(shadow.querySelectorAll('button'));
    expect(allButtons.some((b) => b.textContent === '复制译文 MD')).toBe(false);
    expect(allButtons.some((b) => b.textContent === '下载 .md')).toBe(false);
    expect(shadow.textContent).not.toContain('Markdown 源码');

    viewButtons[1]!.click();
    await vi.waitFor(() => expect(article.textContent).toBe('Original'));
    expect(viewButtons[1]?.getAttribute('aria-pressed')).toBe('true');

    viewButtons[0]!.click();
    await vi.waitFor(() => expect(article.textContent).toBe('译文'));
    expect(viewButtons[0]?.getAttribute('aria-pressed')).toBe('true');

    allButtons.find((button) => button.textContent === '重新翻译')!.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'start-task', force: true })),
    );
    allButtons.find((button) => button.textContent === '关闭')!.click();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it.each(['completed', 'failed', 'cancelled'])('shows the final article after a %s stream', async (status) => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    let emitToReader: ((event: unknown) => void) | undefined;
    const sendMessage = vi.fn(async (message: { type: string }) =>
      message.type === 'start-task' ? { ok: true, id: 'task' } : null,
    );
    const connect = vi.fn(() => {
      const listeners: Array<(msg: unknown) => void> = [];
      emitToReader = (event: unknown) => listeners.forEach((fn) => fn(event));
      return {
        name: 'sparktrans-task-stream',
        onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
        onDisconnect: { addListener: vi.fn() },
        disconnect: vi.fn(),
        postMessage: vi.fn((msg: { type?: string; id?: string }) => {
          if (msg.type !== 'subscribe-task') return;
          queueMicrotask(() => {
            emitToReader?.({
              type: 'TASK_DELTA',
              taskId: msg.id,
              status: 'running',
              total: 1,
              completed: 0,
              percent: 30,
              streaming: { '0': '你', '1': '' },
            });
          });
        }),
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
    await openReader(document, 'Title', 'First\n\nSecond');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('你'));
    const force = Array.from(shadow.querySelectorAll('button')).find((button) => button.textContent === '重新翻译')!;
    expect(force.disabled).toBe(true);
    emitToReader?.({
      type: 'TASK_SNAPSHOT',
      taskId: 'task',
      snapshot: {
        status,
        total: 1,
        completed: status === 'completed' ? 1 : 0,
        results: status === 'completed' ? { '0': '你好', '1': '' } : {},
        failed: [],
      },
    });
    await vi.waitFor(
      () =>
        expect(shadow.querySelector('article')?.textContent).toBe(status === 'completed' ? '你好' : 'First\n\nSecond'),
      { timeout: 2000 },
    );
    expect(force.disabled).toBe(false);
    Array.from(shadow.querySelectorAll('button'))
      .find((button) => button.textContent === '关闭')!
      .click();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });

  it('reconnects after a transient Port disconnect error', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    let attempts = 0;
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn(async (message: { type: string }) =>
          message.type === 'start-task' ? { ok: true, id: 'task' } : null,
        ),
        connect: vi.fn(() => {
          const listeners: Array<(msg: unknown) => void> = [];
          const disconnects: Array<() => void> = [];
          return {
            name: 'sparktrans-task-stream',
            onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
            onDisconnect: { addListener: (fn: () => void) => disconnects.push(fn) },
            disconnect: vi.fn(),
            postMessage: vi.fn((msg: { type?: string; id?: string }) => {
              if (msg.type !== 'subscribe-task') return;
              queueMicrotask(() => {
                if (++attempts === 1) {
                  disconnects.forEach((fn) => fn());
                } else {
                  listeners.forEach((fn) =>
                    fn({
                      type: 'TASK_SNAPSHOT',
                      taskId: msg.id,
                      snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '你好' }, failed: [] },
                    }),
                  );
                }
              });
            }),
          };
        }),
      },
    });
    await openReader(document, 'Title', 'Original');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.textContent).toContain('连接中断，正在重试…'));
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('你好'), { timeout: 2500 });
    Array.from(shadow.querySelectorAll('button'))
      .find((button) => button.textContent === '关闭')!
      .click();
  });

  it('does not cancel a running task when the reader is closed', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    const sendMessage = vi.fn(async (message: { type: string }) =>
      message.type === 'start-task' ? { ok: true, id: 'task' } : null,
    );
    const portDisconnect = vi.fn();
    const portPostMessage = vi.fn((msg: { type?: string; id?: string }, listeners?: Array<(m: unknown) => void>) => {
      if (msg.type === 'subscribe-task') {
        queueMicrotask(() => {
          listeners?.forEach((fn) =>
            fn({
              type: 'TASK_SNAPSHOT',
              taskId: msg.id,
              snapshot: { status: 'running', total: 1, completed: 0, results: {}, failed: [] },
            }),
          );
        });
      }
    });
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage,
        connect: vi.fn(() => {
          const listeners: Array<(msg: unknown) => void> = [];
          return {
            name: 'sparktrans-task-stream',
            onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
            onDisconnect: { addListener: vi.fn() },
            disconnect: portDisconnect,
            postMessage: (msg: { type?: string; id?: string }) => portPostMessage(msg, listeners),
          };
        }),
      },
    });
    await openReader(document, 'Title', 'Original');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toContain('正在等待模型流式输出译文'));
    (shadow.querySelector('.view-switch button[data-view="original"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('Original'));
    Array.from(shadow.querySelectorAll('button'))
      .find((button) => button.textContent === '关闭')!
      .click();
    expect(portDisconnect).toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });
});
