import { extractArticle } from '@/src/dom/extract';
import { pageStatus, translatePage } from '@/src/dom/in-place';
import { openReader } from '@/src/dom/reader';
import { readSettings } from '@/src/services/config';
import { TIMINGS } from '@/src/shared/constants';

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __sparkTransListener?: boolean };
  if (scope.__sparkTransListener) return;
  scope.__sparkTransListener = true;

  function notifyError(message: string) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent =
      ':host{all:initial}div{position:fixed;right:20px;top:20px;z-index:2147483647;background:#fff2f2;color:#791d27;border:1px solid #fecaca;border-radius:10px;padding:10px 14px;font:13px system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.1)}@media(prefers-color-scheme:dark){div{background:#450a0a;color:#fecaca;border-color:#7f1d1d}}';
    const toast = document.createElement('div');
    toast.textContent = message;
    shadow.append(style, toast);
    document.documentElement.append(host);
    setTimeout(() => host.remove(), TIMINGS.statusDismissMs);
  }

  browser.runtime.onMessage.addListener((message: unknown) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return;
    if (message.type === 'page-status') return Promise.resolve({ ok: true, status: pageStatus(document) });

    if (message.type === 'one-click-translate' || message.type === 'one-click-force') {
      return (async () => {
        try {
          const settings = await readSettings();
          await translatePage(document, message.type === 'one-click-force', {
            translateCodeBlocks: settings.translateCodeBlocks,
          });
          return { ok: true };
        } catch (error) {
          const msg = error instanceof Error ? error.message : '无法翻译页面';
          notifyError(msg);
          return { ok: false, error: msg };
        }
      })();
    }

    if (message.type === 'immersive-translate') {
      return (async () => {
        try {
          const article = extractArticle(document);
          const settings = await readSettings();
          await openReader(document, article.title, article.markdown, settings.readerSettings);
          return { ok: true };
        } catch (error) {
          const msg = error instanceof Error ? error.message : '无法打开阅读层';
          notifyError(msg);
          return { ok: false, error: msg };
        }
      })();
    }
  });
});
