import { extractArticle } from '@/src/dom/extract';
import { pageStatus, translatePage } from '@/src/dom/in-place';
import { openReader } from '@/src/dom/reader';
import { readSettings } from '@/src/services/config';
import { TIMINGS } from '@/src/shared/constants';
import { listenForMessage, messageErrorText } from '@/src/shared/messages';

function notifyPage(message: string, tone: 'success' | 'error' = 'error') {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  const palette =
    tone === 'success'
      ? 'background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;}@media(prefers-color-scheme:dark){div{background:#022c22;color:#a7f3d0;border-color:#065f46;}}'
      : 'background:#fff2f2;color:#791d27;border:1px solid #fecaca;}@media(prefers-color-scheme:dark){div{background:#450a0a;color:#fecaca;border-color:#7f1d1d;}}';
  style.textContent = `:host{all:initial}div{position:fixed;right:20px;top:20px;z-index:2147483647;border-radius:10px;padding:10px 14px;font:13px system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.1);${palette}`;
  const toast = document.createElement('div');
  toast.textContent = message;
  shadow.append(style, toast);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), tone === 'success' ? TIMINGS.toastDurationMs : TIMINGS.statusDismissMs);
}

async function copyTextToClipboard(doc: Document, text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* Fallback to execCommand on pages without async clipboard permission (e.g. non-HTTPS). */
    }
  }
  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  const container = doc.body ?? doc.documentElement;
  container.append(textarea);
  try {
    textarea.focus();
    textarea.select();
    if (!doc.execCommand?.('copy')) {
      throw new Error('无法写入剪贴板，请检查页面权限。');
    }
  } finally {
    textarea.remove();
  }
}

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __sparkTransListener?: boolean };
  if (scope.__sparkTransListener) return;
  scope.__sparkTransListener = true;

  listenForMessage((message) => {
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
          const msg = messageErrorText(error, '无法翻译页面');
          notifyPage(msg, 'error');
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
          const msg = messageErrorText(error, '无法打开阅读层');
          notifyPage(msg, 'error');
          return { ok: false, error: msg };
        }
      })();
    }

    if (message.type === 'extract-markdown') {
      return (async () => {
        try {
          const article = extractArticle(document);
          const content = article.markdown.trim();
          if (!content) throw new Error('页面没有可提取的正文内容。');
          await copyTextToClipboard(document, content);
          notifyPage(
            article.fallback ? '已降级提取正文并复制 Markdown 到剪贴板。' : '已复制 Markdown 到剪贴板。',
            'success',
          );
          return { ok: true };
        } catch (error) {
          const msg = messageErrorText(error, '无法提取页面 Markdown');
          notifyPage(msg, 'error');
          return { ok: false, error: msg };
        }
      })();
    }
  });
});
