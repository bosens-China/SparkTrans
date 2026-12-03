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
      return {
        type: 'STATE_SNAPSHOT',
        snapshot:
          starts === 1
            ? { status: 'partial_failed', total: 2, completed: 1, results: { '0': '你好' }, failed: ['1'] }
            : { status: 'completed', total: 1, completed: 1, results: { '1': '// 你好' }, failed: [] },
      };
    });
    vi.stubGlobal('browser', { runtime: { sendMessage } });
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
});
