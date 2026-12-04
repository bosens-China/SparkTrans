import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { TIMINGS } from '@/src/shared/constants';
import { copyTextToClipboard } from './clipboard';
import { createReaderIcon, type ReaderIconName } from './reader-icons';
import { parseReaderMarkdown } from './reader-md';

export interface RenderReaderArticleParams {
  document: Document;
  article: HTMLElement;
  tocItems: HTMLElement;
  content: string;
  isWaitingForStream: boolean;
  codeCopyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  isStale: () => boolean;
  onHeadingClick?: () => void;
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

/** Renders Markdown content into the reader article element and populates TOC navigation. */
export async function renderReaderArticle({
  document,
  article,
  tocItems,
  content,
  isWaitingForStream,
  codeCopyTimers,
  isStale,
  onHeadingClick,
  onNotify,
}: RenderReaderArticleParams): Promise<number> {
  if (isWaitingForStream) {
    const hint = document.createElement('p');
    hint.className = 'loading-hint';
    hint.textContent = '正在等待模型流式输出译文…';
    article.replaceChildren(hint);
    tocItems.replaceChildren();
    return 0;
  }

  const html = await parseReaderMarkdown(content);
  if (isStale()) return tocItems.children.length;

  article.innerHTML = DOMPurify.sanitize(html);
  for (const link of article.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const targetId = href.slice(1);
        if (!targetId) return;
        article.querySelector(`[id="${CSS.escape(targetId)}"]`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      });
    } else {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }

  for (const code of article.querySelectorAll('pre code')) {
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
          if (isStale()) return;
          const resetTimer = setTimeout(() => {
            codeCopyTimers.delete(copyCode);
            if (!isStale() && copyCode.isConnected) {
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

  tocItems.replaceChildren();
  const headings = [...article.querySelectorAll('h1,h2,h3')];
  for (const heading of headings) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'toc-item';
    item.dataset.level = heading.tagName[1] ?? '1';
    item.textContent = heading.textContent;
    item.addEventListener('click', () => {
      heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
      onHeadingClick?.();
    });
    if (!tocItems.children.length) item.classList.add('active');
    tocItems.append(item);
  }
  return headings.length;
}
