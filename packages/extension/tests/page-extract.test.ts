import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__sparkTransListener;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

it('extracts article markdown and copies it directly to clipboard on extract-markdown message', async () => {
  const dom = new JSDOM(
    '<html><head><title>Doc</title></head><body><article><p>Introduction</p><h1>Hello</h1><p>World content for extraction test.</p><p hidden>Private</p></article></body></html>',
    { url: 'https://example.com/docs' },
  );
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });

  const writeText = vi.fn().mockResolvedValue(undefined);
  let listener: ((message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown) | undefined;

  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('Node', dom.window.Node);
  vi.stubGlobal('Element', dom.window.Element);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('defineUnlistedScript', (callback: () => void) => callback());
  vi.stubGlobal('browser', {
    runtime: {
      onMessage: {
        addListener: (cb: typeof listener) => {
          listener = cb;
        },
      },
    },
  });

  await import('@/entrypoints/page');
  expect(listener).toBeTypeOf('function');

  const readyState = vi.spyOn(dom.window.document, 'readyState', 'get').mockReturnValue('interactive');
  for (const type of ['one-click-translate', 'one-click-force', 'immersive-translate', 'extract-markdown']) {
    const reply = vi.fn();
    listener!({ type }, {}, reply);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: false, reason: 'page-loading' }));
  }
  expect(writeText).not.toHaveBeenCalled();
  readyState.mockReturnValue('complete');
  const sendResponse = vi.fn();
  const keepOpen = listener!({ type: 'extract-markdown' }, {}, sendResponse);
  expect(keepOpen).toBe(true);
  await vi.waitFor(() => expect(sendResponse).toHaveBeenCalledWith({ ok: true }));
  expect(writeText).toHaveBeenCalledTimes(1);
  const copied = writeText.mock.calls[0]?.[0] as string;
  expect(copied).toContain('Hello');
  expect(copied).toContain('World content for extraction test.');
  expect(copied).toContain('Introduction');
  expect(copied).not.toContain('Private');

  const toastShadow = dom.window.document.documentElement.lastElementChild?.shadowRoot;
  expect(toastShadow?.textContent).toContain('Markdown');

  const config = await import('@/src/services/config');
  vi.spyOn(config, 'readSettings').mockResolvedValue(config.defaults);
  const openReader = vi.spyOn(await import('@/src/dom/reader'), 'openReader').mockResolvedValue();
  const readerResponse = vi.fn();
  listener!({ type: 'immersive-translate' }, {}, readerResponse);
  await vi.waitFor(() => expect(readerResponse).toHaveBeenCalledWith({ ok: true }));
  expect(openReader).toHaveBeenCalledWith(dom.window.document, 'Doc', copied, config.defaults.readerSettings);
});
