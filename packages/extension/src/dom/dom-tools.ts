import type { ChatPageContext, DomToolRequest, DomToolResult } from '@/src/shared/chat-types';
import { LIMITS } from '@/src/shared/constants';
import { pageRouteKey } from '@/src/shared/urls';
import { extractArticle } from './extract';
import type { TranslationAwareDocument } from '@/src/shared/types';

const IGNORED_SELECTOR = '[data-sparktrans-ui],script,style,noscript,template,link,meta';
const DATA_URI_PATTERN = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[^"'\s)>]*)?;base64,[a-z0-9+/=]{200,}/gi;

interface NodeIndex {
  url: string;
  ids: WeakMap<Element, string>;
  elements: Map<string, WeakRef<Element>>;
}

const indexes = new WeakMap<Document, NodeIndex>();
let nextNodeId = 0;

function indexFor(document: Document): NodeIndex {
  const url = pageRouteKey(document.location.href);
  let index = indexes.get(document);
  if (!index || index.url !== url) {
    index = { url, ids: new WeakMap(), elements: new Map() };
    indexes.set(document, index);
  }
  return index;
}

function nodeIdFor(index: NodeIndex, element: Element): string {
  let id = index.ids.get(element);
  if (!id) {
    id = `n${++nextNodeId}`;
    index.ids.set(element, id);
    index.elements.set(id, new WeakRef(element));
  }
  return id;
}

function findNode(document: Document, nodeId: unknown): Element | undefined {
  if (typeof nodeId !== 'string') return;
  const element = indexFor(document).elements.get(nodeId)?.deref();
  if (element && document.contains(element) && !element.closest(IGNORED_SELECTOR)) return element;
}

function toolError(error: string): DomToolResult {
  return { ok: false, content: error, summary: '读取页面失败', error };
}

const missingNode = '节点 ID 无效或已失效，请先调用 get_dom_tree 获取当前结构中的 nodeId。';

function isHiddenElement(document: Document, element: Element): boolean {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden')?.toLowerCase() === 'true') return true;
  const style = document.defaultView?.getComputedStyle(element);
  return style?.display === 'none' || style?.visibility === 'hidden' || style?.contentVisibility === 'hidden';
}

function directTextPreview(element: Element): string {
  const parts: string[] = [];
  for (const node of element.childNodes) {
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? '').replace(/\s+/g, ' ').trim();
      if (text) parts.push(text);
    }
  }
  const combined = parts.join(' ').trim();
  if (combined) return combined.length > 60 ? `${combined.slice(0, 60)}…` : combined;
  if (element.children.length === 0) {
    const fallback = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
    return fallback.length > 60 ? `${fallback.slice(0, 60)}…` : fallback;
  }
  return '';
}

function formatNodeTag(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = element.id ? `#${element.id}` : '';
  const classes =
    typeof element.className === 'string'
      ? element.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .map((cls) => `.${cls}`)
          .join('')
      : '';
  const attrs: string[] = [];
  const role = element.getAttribute('role')?.trim();
  if (role) attrs.push(`role="${role}"`);
  const aria = element.getAttribute('aria-label')?.trim();
  if (aria) attrs.push(`aria-label="${aria.slice(0, 32)}"`);
  const name = element.getAttribute('name')?.trim();
  if (name) attrs.push(`name="${name.slice(0, 32)}"`);
  const attrStr = attrs.length ? ` ${attrs.join(' ')}` : '';
  return `<${tag}${id}${classes}${attrStr}>`;
}

export interface GetDomTreeArgs {
  nodeId?: string;
  maxDepth?: number;
  maxNodes?: number;
  includeHidden?: boolean;
}

export function getDomTree(document: Document, args: GetDomTreeArgs = {}): DomToolResult {
  const root =
    args.nodeId === undefined ? (document.body ?? document.documentElement) : findNode(document, args.nodeId);
  if (!root || root.closest(IGNORED_SELECTOR)) return toolError(missingNode);
  const index = indexFor(document);
  for (const [id, ref] of index.elements) {
    if (!ref.deref()) index.elements.delete(id);
  }
  const maxDepth = Math.min(12, Math.max(1, Math.trunc(Number(args.maxDepth) || 5)));
  const maxNodes = Math.min(600, Math.max(20, Math.trunc(Number(args.maxNodes) || 250)));
  const includeHidden = Boolean(args.includeHidden);

  const lines: string[] = [];
  let visited = 0;
  let truncatedByNodes = false;

  const walk = (element: Element, depth: number) => {
    if (visited >= maxNodes) {
      truncatedByNodes = true;
      return;
    }
    if (!includeHidden && depth > 0 && isHiddenElement(document, element)) return;

    const nodeId = nodeIdFor(index, element);
    visited++;
    const indent = '  '.repeat(depth);
    const preview = directTextPreview(element);
    const children = [...element.children].filter(
      (child) => !child.matches(IGNORED_SELECTOR) && (includeHidden || !isHiddenElement(document, child)),
    );
    const childHint = depth >= maxDepth && children.length ? ` (可传 nodeId="${nodeId}" 展开)` : '';
    const textPart = preview ? ` "${preview}"` : '';
    lines.push(`${indent}[${nodeId}] ${formatNodeTag(element)}${childHint}${textPart}`);

    if (depth >= maxDepth) return;
    for (const child of children) {
      if (visited >= maxNodes) {
        truncatedByNodes = true;
        break;
      }
      walk(child, depth + 1);
    }
  };

  walk(root, 0);
  const rootId = nodeIdFor(index, root);
  const header = `DOM 层级树（根节点: ${rootId}，最大深度: ${maxDepth}，已展示 ${visited} 个节点${truncatedByNodes ? '，已达节点上限，请传子节点的 nodeId 缩小范围' : ''}）：`;
  return {
    ok: true,
    content: `${header}\n${lines.join('\n')}`,
    summary: `已读取 ${rootId} 层级树（${visited} 个节点）`,
  };
}

export interface GetDomHtmlArgs {
  nodeId?: string;
  offset?: number;
  maxChars?: number;
}

export function getDomHtml(document: Document, args: GetDomHtmlArgs = {}): DomToolResult {
  const target = findNode(document, args.nodeId);
  if (!target) return toolError(missingNode);
  const offset = Math.max(0, Math.trunc(Number(args.offset) || 0));
  const maxChars = Math.min(
    LIMITS.chatDomHtmlChunkChars * 2,
    Math.max(500, Math.trunc(Number(args.maxChars) || LIMITS.chatDomHtmlChunkChars)),
  );

  const clone = target.cloneNode(true) as Element;
  for (const noisy of clone.querySelectorAll(IGNORED_SELECTOR)) {
    noisy.remove();
  }
  const cleanedHtml = clone.outerHTML.replace(DATA_URI_PATTERN, '[data-uri-omitted]');
  const total = cleanedHtml.length;
  const end = Math.min(total, offset + maxChars);
  const slice = cleanedHtml.slice(offset, end);
  const remaining = Math.max(0, total - end);

  const header =
    remaining > 0
      ? `节点 [${args.nodeId}] 渲染后完整 HTML（总计 ${total} 字符，当前片段 ${offset}..${end}，剩余 ${remaining} 字符可传 offset=${end} 继续读取）：`
      : `节点 [${args.nodeId}] 渲染后完整 HTML（总计 ${total} 字符，当前片段 ${offset}..${end}，已读完）：`;

  return {
    ok: true,
    content: `${header}\n\`\`\`html\n${slice}\n\`\`\``,
    summary: `已读取 ${args.nodeId} 的 HTML（${slice.length}/${total} 字符）`,
  };
}

export function executeDomTool(document: Document, request: DomToolRequest, expectedUrl: string): DomToolResult {
  if (pageRouteKey(document.location.href) !== expectedUrl) return toolError('页面已切换，无法继续读取原页面。');
  if (request.name === 'get_dom_tree') {
    return getDomTree(document, request.args as GetDomTreeArgs);
  }
  if (request.name === 'get_dom_html') {
    return getDomHtml(document, request.args as GetDomHtmlArgs);
  }
  return {
    ok: false,
    content: `未知工具：${String(request.name)}`,
    summary: '未知工具',
    error: `未知工具：${String(request.name)}`,
  };
}

export function collectChatPageContext(document: TranslationAwareDocument): ChatPageContext {
  const rawUrl = document.location?.href || '';
  const url = pageRouteKey(rawUrl);
  let domain = '';
  try {
    domain = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    domain = document.location?.hostname?.toLowerCase() || '';
  }
  const pageTitle = document.title || '';
  const status = document.__sparkTransPageStatus?.();
  const translationSummary =
    status === 'translated'
      ? '当前网页正处于 SparkTrans 一键翻译（译文）展示状态，提取内容与 DOM 文本已包含当前译文。'
      : status === 'partial'
        ? '当前网页处于 SparkTrans 一键翻译（部分译文）展示状态。'
        : undefined;

  const article = extractArticle(document);
  return {
    url,
    domain,
    pageTitle: article.title || pageTitle,
    markdown: article.markdown,
    allowDomTools: true,
    translationSummary,
  };
}
