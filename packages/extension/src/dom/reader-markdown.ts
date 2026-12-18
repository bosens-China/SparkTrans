import { renderMarkdownContent } from './markdown-renderer';

export interface RenderReaderArticleParams {
  document: Document;
  article: HTMLElement;
  tocItems: HTMLElement;
  header?: HTMLElement;
  content: string;
  streaming?: boolean;
  isWaitingForStream: boolean;
  codeCopyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  isStale: () => boolean;
  onHeadingClick?: () => void;
  onNotify?: (text: string, tone: 'success' | 'error') => void;
}

const tocClickBindings = new WeakMap<HTMLElement, { article: HTMLElement; onHeadingClick?: () => void }>();

function ensureTocClickDelegation(tocItems: HTMLElement, article: HTMLElement, onHeadingClick?: () => void): void {
  const alreadyBound = tocClickBindings.has(tocItems);
  tocClickBindings.set(tocItems, { article, onHeadingClick });
  if (alreadyBound) return;

  tocItems.addEventListener('click', (event) => {
    const btn = (event.target as Element | null)?.closest<HTMLButtonElement>('button.toc-item');
    if (!btn || !tocItems.contains(btn)) return;
    const ctx = tocClickBindings.get(tocItems);
    if (!ctx) return;
    const index = Number(btn.dataset.tocIndex);
    const headings = ctx.article.querySelectorAll('h1,h2,h3');
    headings[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ctx.onHeadingClick?.();
  });
}

/** Syncs TOC items incrementally and preserves the active heading according to scroll position. */
function syncTocItems(document: Document, tocItems: HTMLElement, headings: Element[], header?: HTMLElement): void {
  const threshold = (header?.getBoundingClientRect().bottom ?? 56) + 30;
  let active = 0;
  headings.forEach((heading, index) => {
    const rect = heading.getBoundingClientRect();
    if (rect.top <= threshold && (rect.height > 0 || rect.top < 0)) active = index;
  });

  const existing = Array.from(tocItems.children) as HTMLButtonElement[];
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i]!;
    const level = heading.tagName[1] ?? '1';
    const text = heading.textContent ?? '';
    let item = existing[i];
    if (!item) {
      item = document.createElement('button');
      item.type = 'button';
      item.className = 'toc-item';
      tocItems.append(item);
    }
    if (item.dataset.tocIndex !== String(i)) item.dataset.tocIndex = String(i);
    if (item.dataset.level !== level) item.dataset.level = level;
    if (item.textContent !== text) item.textContent = text;
    item.classList.toggle('active', i === active);
  }
  while (tocItems.children.length > headings.length) {
    tocItems.lastElementChild?.remove();
  }
}

/** Highlights the TOC button matching the current viewport scroll position. */
export function updateActiveTocItem(article: HTMLElement, tocItems: HTMLElement, header: HTMLElement): void {
  const headings = [...article.querySelectorAll('h1,h2,h3')];
  let active = 0;
  const threshold = header.getBoundingClientRect().bottom + 30;
  headings.forEach((heading, index) => {
    if (heading.getBoundingClientRect().top <= threshold) active = index;
  });
  [...tocItems.children].forEach((item, index) => item.classList.toggle('active', index === active));
}

/** Renders Markdown content into the reader article element via incremental DOM diffing and syncs TOC navigation. */
export async function renderReaderArticle({
  document,
  article,
  tocItems,
  header,
  content,
  streaming = false,
  isWaitingForStream,
  codeCopyTimers,
  isStale,
  onHeadingClick,
  onNotify,
}: RenderReaderArticleParams): Promise<number> {
  if (isWaitingForStream) {
    const existingHint = article.children.length === 1 && article.firstElementChild?.classList.contains('loading-hint');
    if (!existingHint) {
      const hint = document.createElement('p');
      hint.className = 'loading-hint';
      hint.textContent = '正在等待模型流式输出译文…';
      article.replaceChildren(hint);
    }
    if (tocItems.children.length) tocItems.replaceChildren();
    return 0;
  }

  const rendered = await renderMarkdownContent({
    document,
    container: article,
    content,
    codeCopyTimers,
    streaming,
    isStale,
    onNotify,
  });
  if (!rendered) return tocItems.children.length;

  ensureTocClickDelegation(tocItems, article, onHeadingClick);
  const headings = [...article.querySelectorAll('h1,h2,h3')];
  syncTocItems(document, tocItems, headings, header);
  return headings.length;
}
