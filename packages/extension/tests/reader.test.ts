import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
vi.mock('@/src/dom/reader-md', () => ({
  parseReaderMarkdown: async (text: string) => `<p>${text}</p>`,
}));
import { openReader } from '@/src/dom/reader';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setupDom(html = '<html><body></body></html>', width?: number): Document {
  const dom = new JSDOM(html, { url: 'https://example.com' });
  if (width !== undefined) Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  return dom.window.document;
}

describe('reader controls', () => {
  it('switches between translation and original views, uses github-markdown-css & hljs styles, and can force a new translation', async () => {
    const document = setupDom();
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
    expect(overlay.dataset.lightTheme).toBe('paper');
    expect(shadow.querySelector('.site-domain')).toBeNull();
    expect((shadow.querySelector('.status-pill') as HTMLElement).hidden).toBe(true);

    const themeBtn = (mode: 'auto' | 'light' | 'dark') =>
      shadow.querySelector(`button[data-theme-option="${mode}"]`) as HTMLButtonElement;
    const lightPaletteBtn = (palette: 'paper' | 'snow' | 'sage' | 'latte') =>
      shadow.querySelector(`button[data-light-theme-option="${palette}"]`) as HTMLButtonElement;
    const lightThemeGroup = shadow.querySelector('[data-light-theme-group="true"]') as HTMLElement;
    const appearanceBtn = shadow.querySelector('button[aria-label="排版与主题"]') as HTMLButtonElement;
    const closeBtn = shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement;
    expect(appearanceBtn.dataset.tooltip).toBe('排版与主题');
    expect(appearanceBtn.getAttribute('title')).toBeNull();
    expect(closeBtn.dataset.tooltip).toBe('关闭阅读（Esc）');
    expect(closeBtn.dataset.tooltipAlign).toBe('end');
    expect(closeBtn.getAttribute('title')).toBeNull();
    const popover = shadow.querySelector('.appearance-popover') as HTMLElement;
    expect(popover.hidden).toBe(true);
    appearanceBtn.click();
    expect(popover.hidden).toBe(false);
    expect(themeBtn('auto').getAttribute('aria-pressed')).toBe('true');
    expect(lightThemeGroup.hidden).toBe(false);
    expect(lightPaletteBtn('paper').getAttribute('aria-pressed')).toBe('true');

    const toast = shadow.querySelector('.reader-toast') as HTMLElement;
    lightPaletteBtn('sage').click();
    expect(overlay.dataset.lightTheme).toBe('sage');
    expect(lightPaletteBtn('sage').getAttribute('aria-pressed')).toBe('true');
    expect(toast.textContent).toContain('青墨');
    themeBtn('dark').click();
    expect(overlay.dataset.theme).toBe('dark');
    expect(lightThemeGroup.hidden).toBe(true);
    expect(toast.hidden).toBe(false);
    expect(toast.textContent).toContain('深色主题');
    themeBtn('light').click();
    expect(overlay.dataset.theme).toBe('light');
    expect(lightThemeGroup.hidden).toBe(false);
    expect(overlay.dataset.lightTheme).toBe('sage');
    themeBtn('auto').click();
    expect(overlay.dataset.theme).toBe('light');

    (shadow.querySelector('button[data-font-size="19"]') as HTMLButtonElement).click();
    expect(article.style.fontSize).toBe('19px');
    expect(toast.textContent).toContain('大');
    (shadow.querySelector('button[data-width="1100"]') as HTMLButtonElement).click();
    expect(article.style.maxWidth).toBe('1100px');
    expect(toast.textContent).toContain('宽');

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

    (shadow.querySelector('button[aria-label="重新翻译"]') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'start-task', force: true })),
    );
    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it.each(['completed', 'failed', 'cancelled'])('shows the final article after a %s stream', async (status) => {
    const document = setupDom();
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
    const force = shadow.querySelector('button[aria-label="重新翻译"]') as HTMLButtonElement;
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
    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });

  it('reconnects after a transient Port disconnect error', async () => {
    const document = setupDom();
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
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await openReader(document, 'Title', 'Original');
      const shadow = document.documentElement.lastElementChild!.shadowRoot!;
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(shadow.textContent).toContain('连接中断，正在重试…');
      await vi.advanceTimersByTimeAsync(1000);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(shadow.querySelector('article')?.textContent).toBe('你好');
      (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
    } finally {
      vi.useRealTimers();
    }
  });

  it('places the article before the right-hand TOC and switches to a tablet drawer on narrow screens', async () => {
    const document = setupDom('<html><body><h1>Heading</h1></body></html>', 820);
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn(async (message: { type: string }) =>
          message.type === 'start-task' ? { ok: true, id: 'task' } : null,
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
                    snapshot: {
                      status: 'completed',
                      total: 1,
                      completed: 1,
                      results: { '0': '<h1>Heading</h1>' },
                      failed: [],
                    },
                  }),
                );
              });
            }),
          };
        }),
      },
    });
    await openReader(document, 'Title', 'Original');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article h1')?.textContent).toBe('Heading'));

    const layoutChildren = Array.from(shadow.querySelector('.layout')!.children);
    expect(layoutChildren.map((el) => el.tagName)).toEqual(['MAIN', 'ASIDE']);

    const overlay = shadow.querySelector('.overlay') as HTMLElement;
    const aside = shadow.querySelector('aside.toc-panel') as HTMLElement;
    const backdrop = shadow.querySelector('.toc-backdrop') as HTMLElement;
    const tocToggle = shadow.querySelector('button[aria-label="目录"]') as HTMLButtonElement;
    expect(tocToggle.dataset.tooltip).toBe('展开目录');
    expect(tocToggle.getAttribute('title')).toBeNull();
    expect(overlay.dataset.layout).toBe('tablet');
    expect(aside.hidden).toBe(true);
    expect(backdrop.hidden).toBe(true);

    tocToggle.click();
    expect(aside.hidden).toBe(false);
    expect(backdrop.hidden).toBe(false);
    expect(tocToggle.dataset.tooltip).toBe('收起目录');

    backdrop.click();
    expect(aside.hidden).toBe(true);
    expect(backdrop.hidden).toBe(true);
    expect(tocToggle.dataset.tooltip).toBe('展开目录');

    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
  });

  it('does not cancel a running task when the reader is closed', async () => {
    const document = setupDom();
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
    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
    expect(portDisconnect).toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });

  it('shows subtle cache status when translation comes from cache', async () => {
    const document = setupDom();
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, id: 'cached-task' })),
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
                    snapshot: {
                      status: 'completed',
                      fromCache: true,
                      total: 1,
                      completed: 1,
                      results: { '0': '缓存译文' },
                      failed: [],
                    },
                  }),
                );
              });
            }),
          };
        }),
      },
    });
    await openReader(document, 'Title', 'Original');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('缓存译文'));
    const statusPill = shadow.querySelector('.status-pill') as HTMLElement;
    expect(statusPill.hidden).toBe(false);
    expect(statusPill.textContent).toBe('来自缓存');
    expect(statusPill.dataset.tone).toBe('subtle');
    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
  });

  it('syncs translated title from <spark-title>, displays tok/s while streaming, and supports extended light/dark palettes', async () => {
    const document = setupDom();
    let emitToReader: ((event: unknown) => void) | undefined;
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn(async () => ({ ok: true, id: 'stream-task' })),
        connect: vi.fn(() => {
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
                  percent: 45,
                  tokensPerSec: 132,
                  streaming: { __title__: '<spark-title>深入浅出 AI Agent</spark-title>\n\n正在翻译正文', '0': '' },
                });
              });
            }),
          };
        }),
      },
    });

    await openReader(document, 'From Shallow to Deep - Freedium', 'Original body');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('正在翻译正文'));
    expect(shadow.querySelector('.doc-title')?.textContent).toBe('深入浅出 AI Agent');
    expect(shadow.querySelector('.status-pill')?.textContent).toBe('翻译中… 45% · 132 tok/s');

    const overlay = shadow.querySelector('.overlay') as HTMLElement;
    const darkThemeGroup = shadow.querySelector('[data-dark-theme-group="true"]') as HTMLElement;
    expect(darkThemeGroup.hidden).toBe(true);
    (shadow.querySelector('button[data-light-theme-option="mist"]') as HTMLButtonElement).click();
    expect(overlay.dataset.lightTheme).toBe('mist');
    (shadow.querySelector('button[data-theme-option="dark"]') as HTMLButtonElement).click();
    expect(darkThemeGroup.hidden).toBe(false);
    (shadow.querySelector('button[data-dark-theme-option="midnight"]') as HTMLButtonElement).click();
    expect(overlay.dataset.darkTheme).toBe('midnight');

    emitToReader?.({
      type: 'TASK_SNAPSHOT',
      taskId: 'stream-task',
      snapshot: {
        status: 'completed',
        total: 1,
        completed: 1,
        percent: 100,
        results: { __title__: '<spark-title>深入浅出 AI Agent</spark-title>\n\n翻译完成的正文', '0': '' },
        failed: [],
      },
    });
    await vi.waitFor(() => expect((shadow.querySelector('.status-pill') as HTMLElement).hidden).toBe(true));

    (shadow.querySelector('.view-switch button[data-view="original"]') as HTMLButtonElement).click();
    await vi.waitFor(() =>
      expect(shadow.querySelector('.doc-title')?.textContent).toBe('From Shallow to Deep - Freedium'),
    );

    (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
  });
});
