import { copyTextToClipboard } from '@/src/dom/clipboard';
import { extractArticle } from '@/src/dom/extract';
import {
  notifyPageUrlChanged,
  pageStateInfo,
  pageStatus,
  resumeFollowUp,
  stopFollowUp,
  translatePage,
} from '@/src/dom/in-place';
import { openReader } from '@/src/dom/reader';
import { readSettings } from '@/src/services/config';
import { TIMINGS } from '@/src/shared/constants';
import { listenForMessage, messageErrorText } from '@/src/shared/messages';

import type { TranslationAwareDocument } from '@/src/shared/types';

function notifyPage(message: string, tone: 'success' | 'error' = 'error') {
  const host = document.createElement('div');
  host.dataset.sparktransUi = 'toast';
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

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __sparkTransListener?: boolean };
  if (scope.__sparkTransListener) return;
  scope.__sparkTransListener = true;
  (document as TranslationAwareDocument).__sparkTransPageStatus = () => pageStatus(document);

  listenForMessage((message) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return;
    if (message.type === 'page-status') return Promise.resolve({ ok: true, ...pageStateInfo(document) });
    if (message.type === 'page-url-changed') {
      notifyPageUrlChanged('url' in message && typeof message.url === 'string' ? message.url : undefined);
      return Promise.resolve({ ok: true });
    }
    if (message.type === 'stop-follow-up') return Promise.resolve({ ok: true, ...stopFollowUp(document) });
    if (message.type === 'resume-follow-up') {
      return resumeFollowUp(document).then((info) => ({ ok: true, ...info }));
    }

    if (
      document.readyState !== 'complete' &&
      ['one-click-translate', 'one-click-force', 'immersive-translate', 'extract-markdown'].includes(
        String(message.type),
      )
    )
      return Promise.resolve({ ok: false, reason: 'page-loading' });

    if (message.type === 'one-click-translate' || message.type === 'one-click-force') {
      return (async () => {
        try {
          const settings = await readSettings();
          await translatePage(document, message.type === 'one-click-force', {
            translateCodeBlocks: settings.translateCodeBlocks,
            preference: settings.translationPreference,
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
