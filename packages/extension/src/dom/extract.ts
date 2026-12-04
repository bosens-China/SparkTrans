import { Readability } from '@mozilla/readability';
import { htmlToMarkdown } from '@mdream/js';
import { DOM_TRANSLATION } from '@/src/shared/constants';

export interface ExtractedArticle {
  title: string;
  markdown: string;
  fallback: boolean;
}

function preserveMath(document: Document): void {
  for (const script of document.querySelectorAll('script[type^="math/tex"]')) {
    const tex = script.textContent?.trim();
    if (!tex) continue;
    const block = script.getAttribute('type')?.includes('mode=display');
    script.replaceWith(document.createTextNode(block ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`));
  }
  for (const annotation of document.querySelectorAll('annotation[encoding="application/x-tex"]')) {
    const tex = annotation.textContent?.trim();
    const element = annotation.closest('.katex-display') ?? annotation.closest('.katex, mjx-container, math');
    if (!tex || !element || !element.isConnected) continue;
    const block = element.matches('.katex-display,[display="block"],[display="true"]');
    element.replaceWith(document.createTextNode(block ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`));
  }
}

export function extractArticle(document: Document): ExtractedArticle {
  const clone = document.cloneNode(true) as Document;
  preserveMath(clone);
  const fallbackHtml = clone.querySelector('main')?.innerHTML ?? clone.body?.innerHTML ?? '';
  const article = new Readability(clone, { keepClasses: true }).parse();
  const fallback = !article?.content;
  const html = article?.content ?? fallbackHtml;
  const container = document.createElement('div');
  container.innerHTML = html;
  container
    .querySelectorAll(
      `script, style, noscript, svg, video, iframe, [hidden], [aria-hidden="true"], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i], ${DOM_TRANSLATION.adContainerSelector}`,
    )
    .forEach((node) => node.remove());
  if (fallback && !document.querySelector('main'))
    container.querySelectorAll('nav, aside, footer').forEach((node) => node.remove());
  for (const node of container.querySelectorAll('a[href], img[src]')) {
    const attr = node.tagName === 'A' ? 'href' : 'src';
    const value = node.getAttribute(attr);
    if (value) {
      try {
        node.setAttribute(attr, new URL(value, document.baseURI).href);
      } catch {
        /* Keep the original value. */
      }
    }
  }
  return {
    title: article?.title || document.title || '',
    markdown: htmlToMarkdown(container.innerHTML),
    fallback,
  };
}
