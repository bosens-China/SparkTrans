import { renderMarkdownContent } from './markdown-renderer';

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

  const rendered = await renderMarkdownContent({
    document,
    container: article,
    content,
    codeCopyTimers,
    isStale,
    onNotify,
  });
  if (!rendered) return tocItems.children.length;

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
