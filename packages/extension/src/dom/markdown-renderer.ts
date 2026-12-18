import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { TIMINGS } from '@/src/shared/constants';
import { copyTextToClipboard } from './clipboard';
import { reconcileChildren, reconcileNodeRange } from './dom-diff';
import { completeStreamingMarkdown, splitIncrementalMarkdownBlocks } from './markdown-stream';
import { createReaderIcon, type ReaderIconName } from './reader-icons';
import { parseReaderMarkdown } from './reader-md';

export interface RenderMarkdownParams {
  document: Document;
  container: HTMLElement;
  content: string;
  codeCopyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  streaming?: boolean;
  isStale?: () => boolean;
  onNotify?: (text: string, tone: 'success' | 'error') => void;
}

interface RenderedBlock {
  raw: string;
  deferredHighlight: boolean;
  nodes: ChildNode[];
}

interface ContainerRenderState {
  blocks: RenderedBlock[] | null;
}

interface DelegatedHandlerContext {
  codeCopyTimers: Map<HTMLButtonElement, ReturnType<typeof setTimeout>>;
  isStale?: () => boolean;
  onNotify?: (text: string, tone: 'success' | 'error') => void;
}

const renderStates = new WeakMap<HTMLElement, ContainerRenderState>();
const delegatedContexts = new WeakMap<HTMLElement, DelegatedHandlerContext>();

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

function ensureDelegatedListeners(container: HTMLElement, context: DelegatedHandlerContext): void {
  const alreadyBound = delegatedContexts.has(container);
  delegatedContexts.set(container, context);
  if (alreadyBound) return;

  container.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (!target) return;

    const copyBtn = target.closest<HTMLButtonElement>('button.code-copy');
    if (copyBtn && container.contains(copyBtn)) {
      const codeBlock = copyBtn.closest<HTMLElement>('.code-block');
      const plainCode = codeBlock?.dataset.plainCode ?? codeBlock?.querySelector('pre code')?.textContent ?? '';
      const ctx = delegatedContexts.get(container);
      if (!ctx) return;
      const doc = container.ownerDocument;
      const prevTimer = ctx.codeCopyTimers.get(copyBtn);
      if (prevTimer) clearTimeout(prevTimer);
      void copyTextToClipboard(doc, plainCode)
        .then(() => {
          setCopyButtonState(doc, copyBtn, 'check', '已复制', 'copied');
          ctx.onNotify?.('已复制代码', 'success');
        })
        .catch(() => {
          setCopyButtonState(doc, copyBtn, 'alert', '复制失败', 'error');
          ctx.onNotify?.('复制失败', 'error');
        })
        .finally(() => {
          if (!copyBtn.isConnected) return;
          const resetTimer = setTimeout(() => {
            ctx.codeCopyTimers.delete(copyBtn);
            if (copyBtn.isConnected) {
              setCopyButtonState(doc, copyBtn, 'copy', '复制代码');
            }
          }, TIMINGS.toastDurationMs);
          ctx.codeCopyTimers.set(copyBtn, resetTimer);
        });
      return;
    }

    const link = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (link && container.contains(link)) {
      event.preventDefault();
      const targetId = (link.getAttribute('href') ?? '').slice(1);
      if (!targetId) return;
      container.querySelector(`[id="${CSS.escape(targetId)}"]`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  });
}

function sanitizeHtml(document: Document, html: string): string {
  const purifier =
    typeof DOMPurify.sanitize === 'function'
      ? DOMPurify
      : (DOMPurify as unknown as (win: Window) => typeof DOMPurify)(document.defaultView as Window);
  return purifier.sanitize(html);
}

function enhanceDetachedFragment(document: Document, host: HTMLElement, deferHighlight: boolean): void {
  for (const link of host.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (!href.startsWith('#')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }

  for (const code of host.querySelectorAll('pre code')) {
    const pre = code.parentElement;
    if (!pre) continue;
    const plainCode = code.textContent ?? '';
    code.textContent = plainCode;
    const language = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className)?.[1] ?? 'text';
    if (!deferHighlight) {
      hljs.highlightElement(code as HTMLElement);
    }

    const copyCode = document.createElement('button');
    copyCode.type = 'button';
    copyCode.className = 'code-copy';
    setCopyButtonState(document, copyCode, 'copy', '复制代码');

    const toolbar = document.createElement('div');
    toolbar.className = 'code-header';
    const lang = document.createElement('span');
    lang.className = 'code-lang';
    lang.textContent = language;
    toolbar.append(lang, copyCode);

    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';
    wrapper.dataset.plainCode = plainCode;
    wrapper.dataset.codeHighlighted = String(!deferHighlight);
    wrapper.dataset.codeSig = `${language}\0${deferHighlight ? '0' : '1'}\0${plainCode}`;
    pre.before(wrapper);
    wrapper.append(toolbar, pre);
  }
}

async function buildDetachedDom(
  document: Document,
  markdown: string,
  deferHighlight: boolean,
  isStale?: () => boolean,
): Promise<HTMLDivElement | null> {
  const html = await parseReaderMarkdown(markdown);
  if (isStale?.()) return null;
  const detached = document.createElement('div');
  detached.innerHTML = sanitizeHtml(document, html);
  enhanceDetachedFragment(document, detached, deferHighlight);
  return detached;
}

/**
 * Shared incremental Markdown rendering pipeline reused by both the immersive reader and AI chat bubbles.
 * Uses block-level caching + React-style DOM reconciliation (no live container.innerHTML resets) so images,
 * syntax-highlighted code blocks, and earlier paragraphs never flicker or reload during streaming.
 */
export async function renderMarkdownContent({
  document,
  container,
  content,
  codeCopyTimers,
  streaming = false,
  isStale,
  onNotify,
}: RenderMarkdownParams): Promise<boolean> {
  ensureDelegatedListeners(container, { codeCopyTimers, isStale, onNotify });

  const prepared = streaming ? completeStreamingMarkdown(content) : { text: content, hasOpenFence: false };
  const nextRawBlocks = splitIncrementalMarkdownBlocks(prepared.text);
  const state = renderStates.get(container) ?? { blocks: null };

  // Whole-document DOM diff fallback when footnotes or reference link definitions are present.
  if (nextRawBlocks === null) {
    const detached = await buildDetachedDom(document, prepared.text, false, isStale);
    if (!detached) return false;
    reconcileChildren(container, detached);
    renderStates.set(container, { blocks: null });
    return true;
  }

  // Re-validate cached block nodes against live container children (catches external resets like `.loading-hint`).
  const cachedNodes = state.blocks?.flatMap((block) => block.nodes);
  const prevBlocks =
    state.blocks &&
    cachedNodes &&
    cachedNodes.length === container.childNodes.length &&
    cachedNodes.every((node, i) => container.childNodes[i] === node)
      ? state.blocks
      : null;

  if (!prevBlocks) {
    const builtBlocks: RenderedBlock[] = [];
    const allNextNodes: ChildNode[] = [];
    for (let i = 0; i < nextRawBlocks.length; i++) {
      const raw = nextRawBlocks[i]!;
      const deferHighlight = streaming && prepared.hasOpenFence && i === nextRawBlocks.length - 1;
      const detached = await buildDetachedDom(document, raw, deferHighlight, isStale);
      if (!detached) return false;
      const nodes = Array.from(detached.childNodes);
      builtBlocks.push({ raw, deferredHighlight: deferHighlight, nodes });
      allNextNodes.push(...nodes);
    }
    const reconciled = reconcileNodeRange(container, Array.from(container.childNodes), allNextNodes, null);
    let offset = 0;
    for (const block of builtBlocks) {
      const len = block.nodes.length;
      block.nodes = reconciled.slice(offset, offset + len);
      offset += len;
    }
    renderStates.set(container, { blocks: builtBlocks });
    return true;
  }

  // O(1) incremental path: skip every unchanged leading block without parsing, sanitizing, or touching DOM.
  let prefix = 0;
  const minLen = Math.min(prevBlocks.length, nextRawBlocks.length);
  while (prefix < minLen) {
    const prev = prevBlocks[prefix]!;
    const raw = nextRawBlocks[prefix]!;
    const deferHighlight = streaming && prepared.hasOpenFence && prefix === nextRawBlocks.length - 1;
    if (prev.raw !== raw || prev.deferredHighlight !== deferHighlight) break;
    prefix++;
  }

  if (prefix === prevBlocks.length && prefix === nextRawBlocks.length) {
    return true;
  }

  const nextBlocks: RenderedBlock[] = prevBlocks.slice(0, prefix);
  const parsedTail: Array<{ raw: string; deferHighlight: boolean; nodes: ChildNode[] }> = [];
  for (let i = prefix; i < nextRawBlocks.length; i++) {
    const raw = nextRawBlocks[i]!;
    const deferHighlight = streaming && prepared.hasOpenFence && i === nextRawBlocks.length - 1;
    const detached = await buildDetachedDom(document, raw, deferHighlight, isStale);
    if (!detached) return false;
    parsedTail.push({ raw, deferHighlight, nodes: Array.from(detached.childNodes) });
  }

  const oldTailNodes = prevBlocks.slice(prefix).flatMap((block) => block.nodes);
  const nextTailNodes = parsedTail.flatMap((block) => block.nodes);
  const reconciledTail = reconcileNodeRange(container, oldTailNodes, nextTailNodes, null);

  let offset = 0;
  for (const item of parsedTail) {
    const len = item.nodes.length;
    nextBlocks.push({
      raw: item.raw,
      deferredHighlight: item.deferHighlight,
      nodes: reconciledTail.slice(offset, offset + len),
    });
    offset += len;
  }

  renderStates.set(container, { blocks: nextBlocks });
  return true;
}
