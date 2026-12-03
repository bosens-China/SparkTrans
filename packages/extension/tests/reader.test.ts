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
  it('switches views, copies completed text and can force a new translation', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const sendMessage = vi.fn(async (message: { type: string }) =>
      message.type === 'start-task'
        ? { ok: true, id: 'task' }
        : {
            type: 'STATE_SNAPSHOT',
            snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '译文' }, failed: [] },
          },
    );
    vi.stubGlobal('browser', { runtime: { sendMessage } });
    await openReader(document, 'Title', 'Original');
    await vi.waitFor(() =>
      expect(document.documentElement.lastElementChild?.shadowRoot?.querySelector('article')?.textContent).toBe('译文'),
    );
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    const select = shadow.querySelector('select')!;
    select.value = 'original';
    select.dispatchEvent(new dom.window.Event('change'));
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('Original'));
    select.value = 'source';
    select.dispatchEvent(new dom.window.Event('change'));
    expect(shadow.querySelector('pre')?.textContent).toBe('译文');
    const createObjectURL = vi.fn().mockReturnValue('blob:mock');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...dom.window.URL, createObjectURL, revokeObjectURL });
    const buttons = Array.from(shadow.querySelectorAll('button'));
    buttons.find((button) => button.textContent === '复制译文 MD')!.click();
    expect(writeText).toHaveBeenCalledWith('译文');
    await vi.waitFor(() => expect(shadow.querySelector('.status-pill')?.textContent).toBe('译文已复制'));
    buttons.find((button) => button.textContent === '下载 .md')!.click();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(shadow.querySelector('.status-pill')?.textContent).toBe('已开始下载 .md');
    buttons.find((button) => button.textContent === '重新翻译')!.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'start-task', force: true })),
    );
    buttons.find((button) => button.textContent === '关闭')!.click();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('renders streamed partial text before completion and enables copying only when done', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    let done = false;
    const sendMessage = vi.fn(async (message: { type: string }) =>
      message.type === 'start-task'
        ? { ok: true, id: 'task' }
        : {
            type: 'STATE_SNAPSHOT',
            snapshot: done
              ? { status: 'completed', total: 1, completed: 1, results: { '0': '你好' }, failed: [] }
              : { status: 'running', total: 1, completed: 0, results: {}, streaming: { '0': '你' }, failed: [] },
          },
    );
    vi.stubGlobal('browser', { runtime: { sendMessage } });
    await openReader(document, 'Title', 'Original');
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('你'));
    const copy = Array.from(shadow.querySelectorAll('button')).find((button) => button.textContent === '复制译文 MD')!;
    expect(copy.disabled).toBe(true);
    done = true;
    await vi.waitFor(() => expect(shadow.querySelector('article')?.textContent).toBe('你好'), { timeout: 2000 });
    expect(copy.disabled).toBe(false);
    Array.from(shadow.querySelectorAll('button'))
      .find((button) => button.textContent === '关闭')!
      .click();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });

  it('reconnects after a transient task-status error', async () => {
    const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com' });
    const document = dom.window.document;
    const attach = dom.window.Element.prototype.attachShadow;
    vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
      return attach.call(this, { mode: 'open' });
    });
    let attempts = 0;
    vi.stubGlobal('browser', {
      runtime: {
        sendMessage: vi.fn(async (message: { type: string }) => {
          if (message.type === 'start-task') return { ok: true, id: 'task' };
          if (++attempts === 1) throw new Error('temporarily disconnected');
          return {
            type: 'STATE_SNAPSHOT',
            snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '你好' }, failed: [] },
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
      message.type === 'start-task'
        ? { ok: true, id: 'task' }
        : { type: 'STATE_SNAPSHOT', snapshot: { status: 'running', total: 1, completed: 0, results: {}, failed: [] } },
    );
    vi.stubGlobal('browser', { runtime: { sendMessage } });
    await openReader(document, 'Title', 'Original');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ type: 'task-status', id: 'task' }));
    const shadow = document.documentElement.lastElementChild!.shadowRoot!;
    Array.from(shadow.querySelectorAll('button'))
      .find((button) => button.textContent === '关闭')!
      .click();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'cancel-task', id: 'task' });
  });
});
