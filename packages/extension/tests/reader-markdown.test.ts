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
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { openReader } = await import('@/src/dom/reader');
  await openReader(dom.window.document, 'Title', 'original');
  const shadow = dom.window.document.documentElement.lastElementChild!.shadowRoot!;
  await vi.waitFor(() => expect(shadow.querySelector('article h1')?.textContent).toBe('Heading'));
  expect(shadow.querySelector('article table td')?.textContent).toBe('A');
  expect(shadow.querySelector('article input[type="checkbox"]')?.hasAttribute('disabled')).toBe(true);
  expect(shadow.querySelector('article pre code .hljs-keyword')?.textContent).toBe('const');

  expect(shadow.querySelector('article .code-block > pre')).not.toBeNull();
  expect(shadow.querySelector('article pre button.code-copy')).toBeNull();
  expect(shadow.querySelector('article .code-block .code-header .code-lang')?.textContent).toBe('js');
  const copyBtn = shadow.querySelector('article .code-block button.code-copy') as HTMLButtonElement;
  expect(copyBtn).not.toBeNull();
  expect(copyBtn.getAttribute('aria-label')).toBe('复制代码');
  expect(copyBtn.dataset.tooltip).toBe('复制代码');
  expect(copyBtn.dataset.tooltipPos).toBe('left');
  expect(copyBtn.getAttribute('title')).toBeNull();
  expect(copyBtn.textContent).toBe('');
  expect(copyBtn.querySelector('svg')).not.toBeNull();
  copyBtn.click();
  await vi.waitFor(() => expect(copyBtn.getAttribute('aria-label')).toBe('已复制'));
  expect(copyBtn.dataset.tooltip).toBe('已复制');
  expect(writeText).toHaveBeenCalledWith('const name = "Ada";\n');

  expect(shadow.querySelector('aside.toc-panel nav button')?.textContent).toBe('Heading');
  expect(shadow.querySelector('.reader-toast')?.textContent).toBe('已复制代码');
  expect((shadow.querySelector('.reader-toast') as HTMLElement).hidden).toBe(false);
  (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
});

it('renders KaTeX math, GitHub alerts, footnotes, and ==highlight== cleanly', async () => {
  const dom = new JSDOM('<html><body></body></html>', { url: 'https://example.com/' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Node', dom.window.Node);
  vi.stubGlobal('Element', dom.window.Element);
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  const translated = [
    '质能方程 $E = mc^2$ 费用为 $5 和 $10，==重点内容==[^note]。',
    '',
    '$$',
    '\\int_0^1 x^2 dx = \\frac{1}{3}',
    '$$',
    '',
    '\\[a^2 + b^2 = c^2\\]',
    '',
    '> [!NOTE]',
    '> 备注正文内容',
    '',
    '> [!WARNING]',
    '> 警告正文内容',
    '',
    '<pre>\n[^sample]: literal\n</pre>',
    '',
    '再次引用[^note]。',
    '',
    '[^note]: 这是脚注说明',
  ].join('\n');
  vi.stubGlobal('browser', {
    runtime: {
      sendMessage: vi.fn(async (message: { type: string }) =>
        message.type === 'start-task' ? { ok: true, id: 'm' } : null,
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
  await openReader(dom.window.document, 'Math', 'original');
  const shadow = dom.window.document.documentElement.lastElementChild!.shadowRoot!;
  await vi.waitFor(() => expect(shadow.querySelector('article .math-inline math')).not.toBeNull());

  const article = shadow.querySelector('article')!;
  expect(article.querySelectorAll('.math-block math')).toHaveLength(2);
  expect(article.querySelector('annotation')).toBeNull();
  expect(article.textContent).not.toContain('\\frac{1}{3}');
  expect(article.textContent).toContain('$5 和 $10');
  expect(article.querySelector('mark')?.textContent).toBe('重点内容');

  expect(article.querySelector('.markdown-alert.markdown-alert-note .markdown-alert-title')?.textContent).toBe('备注');
  expect(article.querySelector('.markdown-alert.markdown-alert-warning .markdown-alert-title')?.textContent).toBe(
    '注意',
  );

  const fnRef = article.querySelector('.footnote-ref a') as HTMLAnchorElement;
  expect(fnRef).not.toBeNull();
  expect(fnRef.getAttribute('href')).toBe('#fn-1');
  expect(article.querySelector('pre')?.textContent).toContain('[^sample]: literal');
  expect(article.querySelector('#fnref-1-2')?.getAttribute('href')).toBe('#fn-1');
  expect(article.querySelector('[aria-label="返回正文"]')?.getAttribute('href')).toBe('#fnref-1');
  expect(fnRef.hasAttribute('target')).toBe(false);
  expect(article.querySelector('section.footnotes li#fn-1')?.textContent).toContain('这是脚注说明');

  (shadow.querySelector('button[aria-label="关闭"]') as HTMLButtonElement).click();
});

it('opens an interactive click-to-zoom image lightbox and closes only the lightbox on Escape', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Node', dom.window.Node);
  vi.stubGlobal('Element', dom.window.Element);
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  const translated = '[![Diagram caption](https://example.com/diagram.png)](https://example.com/big)';
  vi.stubGlobal('browser', {
    runtime: {
      sendMessage: vi.fn(async (message: { type: string }) =>
        message.type === 'start-task' ? { ok: true, id: 'img' } : null,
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
  await openReader(dom.window.document, 'Images', 'original');
  const shadow = dom.window.document.documentElement.lastElementChild!.shadowRoot!;
  await vi.waitFor(() => expect(shadow.querySelector('article img')).not.toBeNull());

  const img = shadow.querySelector('article img') as HTMLImageElement;
  const lightbox = shadow.querySelector('.reader-lightbox') as HTMLElement;
  const previewImg = shadow.querySelector('.lightbox-img') as HTMLImageElement;
  const zoomLabel = shadow.querySelector('.lightbox-zoom') as HTMLButtonElement;
  const caption = shadow.querySelector('.lightbox-caption') as HTMLElement;
  expect(lightbox.hidden).toBe(true);

  img.click();
  expect(lightbox.hidden).toBe(false);
  expect(previewImg.src).toBe('https://example.com/diagram.png');
  expect(caption.textContent).toBe('Diagram caption');
  expect(zoomLabel.textContent).toBe('100%');

  (shadow.querySelector('button[aria-label="放大"]') as HTMLButtonElement).click();
  expect(zoomLabel.textContent).toBe('125%');
  (shadow.querySelector('button[aria-label="缩小"]') as HTMLButtonElement).click();
  expect(zoomLabel.textContent).toBe('100%');

  previewImg.click();
  expect(zoomLabel.textContent).toBe('200%');
  previewImg.click();
  expect(zoomLabel.textContent).toBe('100%');

  (shadow.querySelector('button[aria-label="放大"]') as HTMLButtonElement).click();
  expect(zoomLabel.textContent).toBe('125%');
  zoomLabel.click();
  expect(zoomLabel.textContent).toBe('100%');

  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(lightbox.hidden).toBe(true);
  expect(dom.window.document.documentElement.lastElementChild?.shadowRoot).toBe(shadow);

  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(dom.window.document.documentElement.lastElementChild?.shadowRoot).toBeNull();
});
