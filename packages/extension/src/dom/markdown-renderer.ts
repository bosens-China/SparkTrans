import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { TIMINGS } from '@/src/shared/constants';
import { copyTextToClipboard } from './clipboard';
import { createReaderIcon, type ReaderIconName } from './reader-icons';
import { parseReaderMarkdown } from './reader-md';

export interface RenderMarkdownParams {
  document: Document;
  container: HTMLElement;
  content: string;
  codeCopyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  isStale?: () => boolean;
  onNotify?: (text: string, tone: 'success' | 'error') => void;
}

function setCopyButtonState(
  document: Document,
  button: HTMLButtonElement,
  icon: ReaderIconName,
  label: string,
  state?: 'copied' | 'error',
): void {
  button.replaceChildren(createReaderIcon(document, icon, 15));
  button.setAttribute('aria-label', label);
  button.dataset.tooltip = label;
  button.dataset.tooltipPos = 'left';
  if (state) button.dataset.state = state;
  else delete button.dataset.state;
}

/**
 * Shared Markdown rendering pipeline reused by both the immersive reader and AI chat bubbles.
 * Parses GFM/KaTeX/alerts/footnotes, sanitizes HTML via DOMPurify, enforces safe external links,
 * and enhances fenced code blocks with highlight.js and one-click copy buttons.
 */
export async function renderMarkdownContent({
  document,
  container,
  content,
  codeCopyTimers,
  isStale,
  onNotify,
}: RenderMarkdownParams): Promise<boolean> {
  const html = await parseReaderMarkdown(content);
  if (isStale?.()) return false;

  const purifier =
    typeof DOMPurify.sanitize === 'function'
      ? DOMPurify
      : (DOMPurify as unknown as (win: Window) => typeof DOMPurify)(document.defaultView as Window);
  container.innerHTML = purifier.sanitize(html);
  for (const link of container.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const targetId = href.slice(1);
        if (!targetId) return;
        container.querySelector(`[id="${CSS.escape(targetId)}"]`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      });
    } else {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }

  for (const code of container.querySelectorAll('pre code')) {
    const pre = code.parentElement;
    if (!pre) continue;
    const plainCode = code.textContent ?? '';
    code.textContent = plainCode;
    const language = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className)?.[1] ?? 'text';
    hljs.highlightElement(code as HTMLElement);

    const copyCode = document.createElement('button');
    copyCode.type = 'button';
    copyCode.className = 'code-copy';
    setCopyButtonState(document, copyCode, 'copy', '复制代码');

    copyCode.addEventListener('click', () => {
      const prevTimer = codeCopyTimers.get(copyCode);
      if (prevTimer) clearTimeout(prevTimer);
      void copyTextToClipboard(document, plainCode)
        .then(() => {
          setCopyButtonState(document, copyCode, 'check', '已复制', 'copied');
          onNotify?.('已复制代码', 'success');
        })
        .catch(() => {
          setCopyButtonState(document, copyCode, 'alert', '复制失败', 'error');
          onNotify?.('复制失败', 'error');
        })
        .finally(() => {
          if (isStale?.()) return;
          const resetTimer = setTimeout(() => {
            codeCopyTimers.delete(copyCode);
            if (!isStale?.() && copyCode.isConnected) {
              setCopyButtonState(document, copyCode, 'copy', '复制代码');
            }
          }, TIMINGS.toastDurationMs);
          codeCopyTimers.set(copyCode, resetTimer);
        });
    });

    const toolbar = document.createElement('div');
    toolbar.className = 'code-header';
    const lang = document.createElement('span');
    lang.className = 'code-lang';
    lang.textContent = language;
    toolbar.append(lang, copyCode);

    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    pre.before(wrapper);
    wrapper.append(toolbar, pre);
  }

  return true;
}
