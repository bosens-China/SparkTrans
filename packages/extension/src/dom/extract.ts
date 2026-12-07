import { htmlToMarkdown } from '@mdream/js';
import { clean } from '@mdream/js/clean';
import { withMinimalPreset } from '@mdream/js/preset/minimal';

export interface ExtractedArticle {
  title: string;
  markdown: string;
  fallback: boolean;
}

type MathPlaceholder = { tex: string; display: boolean } | { description: string; display: boolean };

function extractMathNode(element: Element): MathPlaceholder | null {
  if (element.matches('script[type^="math/tex" i]')) {
    if (element.matches('[hidden],[aria-hidden="true" i]')) return null;
    const tex = element.textContent?.trim();
    if (!tex) return null;
    const type = element.getAttribute('type') ?? '';
    return { tex, display: /mode=display/i.test(type) };
  }
  if (!element.matches('.katex-display, .katex, mjx-container, math')) return null;
  const texNode = element.querySelector('annotation[encoding*="tex" i], script[type^="math/tex" i]');
  const tex = texNode?.textContent?.trim();
  const display =
    element.matches('.katex-display, mjx-container[display="true" i], math[display="block" i]') ||
    Boolean(element.querySelector('math[display="block" i], script[type*="mode=display" i]'));
  if (tex) return { tex, display };
  const svg = element.matches('mjx-container') && element.querySelector('svg');
  if (!svg) return null;
  const description =
    [
      element.getAttribute('aria-label'),
      svg.getAttribute('aria-label'),
      svg.querySelector('title')?.textContent,
      svg.querySelector('desc')?.textContent,
    ]
      .map((value) => value?.trim())
      .find(Boolean) ?? '';
  return { description, display };
}

function visibleBody(document: Document): { root: HTMLElement; mathPlaceholders: Map<string, MathPlaceholder> } {
  const copy = document.implementation.createHTMLDocument();
  const mathPlaceholders = new Map<string, MathPlaceholder>();
  const styleOf = (element: Element) => document.defaultView?.getComputedStyle(element);
  const hidesSubtree = (element: Element, style: CSSStyleDeclaration | undefined) =>
    element.matches(
      '[data-sparktrans-ui],[hidden],[aria-hidden="true" i],script,style,noscript,template,textarea,input,select,svg,video,audio,canvas,iframe,object,embed',
    ) ||
    style?.display === 'none' ||
    style?.contentVisibility === 'hidden' ||
    style?.opacity === '0';

  let mathPrefix = '';
  function appendMath(math: MathPlaceholder, parent: Element) {
    if (!mathPrefix) {
      // Generated only on pages with math. getRandomValues also works on HTTP pages.
      const source = document.body?.textContent ?? '';
      do {
        mathPrefix = `SPARKMATH${crypto.getRandomValues(new Uint32Array(4)).join('')}X`;
      } while (source.includes(mathPrefix));
    }
    const token = `${mathPrefix}${mathPlaceholders.size}TOKEN`;
    mathPlaceholders.set(token, math);
    if (math.display) {
      const block = copy.createElement('p');
      block.textContent = token;
      parent.append(block);
    } else {
      parent.append(copy.createTextNode(token));
    }
  }

  function appendVisible(element: Element, parent: Element) {
    const style = styleOf(element);
    if (element.matches('script[type^="math/tex" i]')) {
      const math = extractMathNode(element);
      if (math) appendMath(math, parent);
      return;
    }
    if (hidesSubtree(element, style)) return;
    // Descendants can override inherited visibility, unlike display: none.
    const visible = style?.visibility !== 'hidden' && style?.visibility !== 'collapse';
    if (visible) {
      const math = extractMathNode(element);
      if (math) {
        appendMath(math, parent);
        return;
      }
    }
    const container = visible ? copy.importNode(element, false) : parent;
    if (visible) parent.append(container);
    if (element.matches('details:not([open])')) {
      const summary = element.querySelector(':scope > summary');
      if (summary) appendVisible(summary, container);
      return;
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 1) appendVisible(child as Element, container);
      else if (visible && child.nodeType === 3) container.append(copy.createTextNode(child.nodeValue!));
    }
  }

  const root = copy.createElement('div');
  if (document.body && !hidesSubtree(document.documentElement, styleOf(document.documentElement))) {
    appendVisible(document.body, root);
  }
  return { root, mathPlaceholders };
}

function restoreMath(markdown: string, mathPlaceholders: Map<string, MathPlaceholder>): string {
  let result = markdown;
  for (const [token, math] of mathPlaceholders) {
    let replacement: string;
    if ('tex' in math) {
      replacement = math.display ? `\n\n$$\n${math.tex}\n$$\n\n` : `$${math.tex}$`;
    } else {
      const description = math.description.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()<>!$|]/g, '\\$&');
      const label = description ? `[公式：${description}]` : '[公式]';
      replacement = math.display ? `\n\n${label}\n\n` : label;
    }
    result = math.display
      ? result.replace(new RegExp('\\n*' + token + '\\n*', 'g'), () => replacement)
      : result.replaceAll(token, () => replacement);
  }
  return result.trim();
}

export function extractArticle(document: Document): ExtractedArticle {
  const { root: body, mathPlaceholders } = visibleBody(document);
  const articles = body.querySelector('main') ? [] : [...body.querySelectorAll('article:not(article article)')];
  const html = articles.length
    ? `<main>${articles.map((article) => article.outerHTML).join('\n')}</main>`
    : body.innerHTML;
  const origin = document.baseURI || undefined;
  const minimal = htmlToMarkdown(html, withMinimalPreset({ origin, clean: { ...clean(), emptyImages: false } })).trim();
  const fallback = !minimal;
  const rawMarkdown = minimal || htmlToMarkdown(body.innerHTML, { origin }).trim();
  const markdown = mathPlaceholders.size ? restoreMath(rawMarkdown, mathPlaceholders) : rawMarkdown;
  return {
    title: document.title || '',
    markdown,
    fallback,
  };
}
