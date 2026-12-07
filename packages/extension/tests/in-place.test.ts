import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageStatus, translatePage } from '@/src/dom/in-place';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('in-place translation', () => {
  it('retries only failed content and keeps successful translations', async () => {
    const dom = new JSDOM('<html><body><p>Hello</p><pre><code>// hello</code></pre></body></html>');
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    vi.stubGlobal('NodeFilter', dom.window.NodeFilter);
    let starts = 0;
    const sendMessage = vi.fn(async (message: { type: string; id?: string }) => {
      if (message.type === 'start-task') return { ok: true, id: String(++starts) };
      if (message.type === 'retry-task') {
        starts++;
        return { ok: true };
      }
      return null;
    });
    const connect = vi.fn(() => {
      const listeners: Array<(msg: unknown) => void> = [];
      return {
        name: 'sparktrans-task-stream',
        onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
        onDisconnect: { addListener: vi.fn() },
        disconnect: vi.fn(),
        postMessage: vi.fn((msg: { type?: string; id?: string }) => {
          if (msg.type !== 'subscribe-task') return;
          // The follow-up scan starts a separate task for the site's replacement text.
          // Keep it pending so we can check that replay did not overwrite that text.
          if (starts > 2) return;
          const snapshot =
            starts === 1
              ? { status: 'partial_failed', total: 2, completed: 1, results: { '0': '你好' }, failed: ['1'] }
              : { status: 'completed', total: 1, completed: 1, results: { '1': '// 你好' }, failed: [] };
          queueMicrotask(() => {
            listeners.forEach((fn) => fn({ type: 'TASK_SNAPSHOT', taskId: msg.id, snapshot }));
          });
        }),
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
    await translatePage(document);
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    const retry = Array.from(shadow.querySelectorAll('button')).find(
      (button) => button.textContent === '重试失败内容',
    )!;
    await vi.waitFor(() => expect(retry.hidden).toBe(false));
    expect(pageStatus(document)).toBe('partial');
    expect(document.querySelector('p')?.textContent).toBe('你好');
    retry.click();
    await vi.waitFor(() => expect(document.querySelector('code')?.textContent).toBe('// 你好'));
    await vi.waitFor(() => expect(pageStatus(document)).toBe('translated'));
    expect(sendMessage).toHaveBeenCalledWith({ type: 'retry-task', id: '1' });
    await translatePage(document);
    expect(document.querySelector('p')?.textContent).toBe('Hello');
    expect(document.querySelector('code')?.textContent).toBe('// hello');
    expect(document.documentElement.lastElementChild?.shadowRoot?.querySelector('.status')?.textContent).toBe(
      '已还原原文',
    );
    document.querySelector('p')!.textContent = 'Changed by page';
    await expect(translatePage(document)).rejects.toThrow('部分内容无法安全回填');
    expect(pageStatus(document)).toBe('partial');
    expect(document.querySelector('p')?.textContent).toBe('Changed by page');
  });

  it.each(['completed', 'cancelled'])('updates live previews and handles a %s task', async (endStatus) => {
    const dom = new JSDOM('<html><body><p>First</p><p>Second</p></body></html>', {
      url: `https://example.com/streaming/${endStatus}`,
    });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    vi.stubGlobal('NodeFilter', dom.window.NodeFilter);
    let emitToPage: ((event: unknown) => void) | undefined;
    const sendMessage = vi.fn(async (message: { type: string }) => {
      if (message.type === 'start-task') return { ok: true, id: 'stream-task' };
      return null;
    });
    const connect = vi.fn(() => {
      const listeners: Array<(msg: unknown) => void> = [];
      emitToPage = (event: unknown) => listeners.forEach((fn) => fn(event));
      return {
        name: 'sparktrans-task-stream',
        onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
        onDisconnect: { addListener: vi.fn() },
        disconnect: vi.fn(),
        postMessage: vi.fn((msg: { type?: string; id?: string }) => {
          if (msg.type !== 'subscribe-task') return;
          queueMicrotask(() => {
            emitToPage?.({
              type: 'TASK_SNAPSHOT',
              taskId: msg.id,
              snapshot: {
                status: 'running',
                total: 1,
                completed: 0,
                unitTotal: 2,
                unitCompleted: 0,
                percent: 0,
                results: {},
                failed: [],
              },
            });
            emitToPage?.({
              type: 'TASK_DELTA',
              taskId: msg.id,
              status: 'running',
              total: 1,
              completed: 0,
              unitTotal: 2,
              unitCompleted: 1,
              percent: 50,
              streaming: { '0': '第一段' },
            });
          });
        }),
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
    await translatePage(document);
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(document.querySelectorAll('p')[0]?.textContent).toBe('第一段'));
    expect(document.querySelectorAll('p')[1]?.textContent).toBe('Second');
    expect(shadow.querySelector('.label')?.textContent).toBe('翻译中… 50%');
    expect((shadow.querySelector('.progress-fill') as HTMLElement).style.width).toBe('50%');

    if (endStatus === 'cancelled') {
      emitToPage?.({
        type: 'TASK_SNAPSHOT',
        taskId: 'stream-task',
        snapshot: {
          status: 'cancelled',
          total: 1,
          completed: 0,
          results: {},
          failed: [],
        },
      });
      expect(document.querySelector('p')?.textContent).toBe('First');
      expect(pageStatus(document)).toBe('original');
      await translatePage(document);
      expect(sendMessage).toHaveBeenCalledTimes(2);
      return;
    }

    // Stale lower-percent snapshot never pulls the progress bar backwards
    emitToPage?.({
      type: 'TASK_SNAPSHOT',
      taskId: 'stream-task',
      snapshot: {
        status: 'running',
        total: 1,
        completed: 0,
        unitTotal: 2,
        unitCompleted: 0,
        percent: 10,
        results: {},
        failed: [],
      },
    });
    expect(shadow.querySelector('.label')?.textContent).toBe('翻译中… 50%');
    expect((shadow.querySelector('.progress-fill') as HTMLElement).style.width).toBe('50%');

    emitToPage?.({
      type: 'TASK_SNAPSHOT',
      taskId: 'stream-task',
      snapshot: {
        status: 'completed',
        total: 1,
        completed: 1,
        unitTotal: 2,
        unitCompleted: 2,
        percent: 100,
        results: { '0': '最终译文', '1': '第二段' },
        failed: [],
      },
    });
    await vi.waitFor(() => expect(document.querySelectorAll('p')[1]?.textContent).toBe('第二段'), { timeout: 1500 });
    expect(document.querySelectorAll('p')[0]?.textContent).toBe('最终译文');
    expect(pageStatus(document)).toBe('translated');
    await translatePage(document);
    expect(document.querySelector('p')?.textContent).toBe('First');
  });

  it.each(['TASK_SNAPSHOT', 'TASK_DELTA'])('ignores %s after SPA navigation', async (type) => {
    const dom = new JSDOM('<p>Hello</p>', { url: 'https://example.com/old' });
    vi.stubGlobal('NodeFilter', dom.window.NodeFilter);
    let emit!: (event: unknown) => void;
    const disconnect = vi.fn();
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn().mockResolvedValue({ ok: true, id: 'old' }),
        connect: () => ({
          postMessage: vi.fn(),
          disconnect,
          onMessage: {
            addListener(fn: typeof emit) {
              emit = fn;
            },
          },
          onDisconnect: { addListener: vi.fn() },
        }),
      },
    });
    const { document, history } = dom.window;
    await translatePage(document);
    history.pushState({}, '', '/new');
    const progress = { status: 'running', total: 1, completed: 0, results: { '0': '旧页面' }, failed: [] };
    emit({ type, taskId: 'old', ...progress, snapshot: progress });
    expect(document.querySelector('p')?.textContent).toBe('Hello');
    expect(pageStatus(document)).toBe('original');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('leaves skipped units (value equal to original) untouched without mutating the DOM node', async () => {
    const dom = new JSDOM('<html><body><p>已是中文</p><p>Translate me</p></body></html>', {
      url: 'https://example.com/skip',
    });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    vi.stubGlobal('NodeFilter', dom.window.NodeFilter);
    const firstTextNode = document.querySelectorAll('p')[0]!.firstChild as Text;
    const dataSetterSpy = vi.spyOn(firstTextNode, 'data', 'set');

    const sendMessage = vi.fn(async (message: { type: string }) => {
      if (message.type === 'start-task') return { ok: true, id: 'skip-task' };
      return null;
    });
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
                snapshot: {
                  status: 'completed',
                  total: 1,
                  completed: 1,
                  unitTotal: 2,
                  unitCompleted: 2,
                  percent: 100,
                  results: { '0': '已是中文', '1': '翻译我' },
                  failed: [],
                },
              }),
            );
          });
        }),
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
    await translatePage(document);
    await vi.waitFor(() => expect(document.querySelectorAll('p')[1]?.textContent).toBe('翻译我'));
    expect(dataSetterSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('p')[0]?.textContent).toBe('已是中文');
    expect(pageStatus(document)).toBe('translated');
  });
});
