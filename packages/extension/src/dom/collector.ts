import { DOM_TRANSLATION } from '@/src/shared/constants';
import type { Unit } from '@/src/shared/types';
import { clearNodeMarker, getNodeMarker, markTranslatedNode, restoreMarkedNode } from './node-markers';
import { simplifiedHtml } from './simplified-html';

export interface TextSnapshot {
  node: Text;
  original: string;
  translated?: string;
  parts?: TextSnapshot[];
}
export interface PageText {
  units: Unit[];
  nodes: Map<string, TextSnapshot>;
}
export interface CollectOptions {
  translateCodeBlocks?: boolean;
  prompt?: string;
  roots?: Element[];
  idPrefix?: string;
  skipNodes?: Pick<WeakSet<Text>, 'has'>;
  beforeMutate?: (fn: () => void) => void;
}
export interface ApplyOptions {
  phase?: 'preview' | 'final';
  prompt?: string;
  beforeMutate?: (fn: () => void) => void;
}

function splitCodePartsByLine(codeBlock: Element, parts: TextSnapshot[]): TextSnapshot[][] {
  const groups: TextSnapshot[][] = [];
  let current: TextSnapshot[] = [];
  let prevLineEl: Element | null = null;

  const pushCurrent = () => {
    if (current.length) {
      groups.push(current);
      current = [];
    }
  };

  for (const part of parts) {
    const rawLineEl = part.node.parentElement?.closest('[data-line], .line, .hljs-ln-line') ?? null;
    const lineEl = rawLineEl && codeBlock.contains(rawLineEl) ? rawLineEl : null;
    const isBreak = !lineEl && /^[\r\n\s]+$/.test(part.original) && part.original.includes('\n');
    if (isBreak) {
      pushCurrent();
      prevLineEl = null;
      continue;
    }
    if (current.length && lineEl !== prevLineEl && (lineEl !== null || prevLineEl !== null)) {
      pushCurrent();
    }
    prevLineEl = lineEl;
    current.push(part);
  }
  pushCurrent();

  return groups;
}

const SEMANTIC_ANCESTOR_TAGS = new Set([
  'header',
  'nav',
  'main',
  'article',
  'section',
  'aside',
  'footer',
  'blockquote',
  'ul',
  'ol',
  'dl',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'figure',
  'details',
  'dialog',
  'form',
  'fieldset',
]);

function domAncestry(
  element: Element,
  root: Element,
  siblingIndices: Map<Element, number>,
): { path: number[]; ancestors: string[] } {
  const path: number[] = [];
  const ancestors: string[] = [];
  let current: Element | null = element;
  while (current && current !== root) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    if (!siblingIndices.has(current)) {
      let index = 0;
      for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
        siblingIndices.set(child, index++);
      }
    }
    path.push(siblingIndices.get(current)!);
    if (current !== element) {
      const tag = current.localName.toLowerCase();
      ancestors.push(SEMANTIC_ANCESTOR_TAGS.has(tag) ? tag : '');
    }
    current = parent;
  }
  path.reverse();
  ancestors.reverse();
  return { path, ancestors };
}

function normalizeRoots(document: Document, rawRoots?: Element[]): Element[] {
  if (!document.body) return [];
  if (!rawRoots?.length) return [document.body];
  const unique = new Set<Element>();
  for (const el of rawRoots) {
    if (!el.isConnected || !document.body.contains(el)) continue;
    const codeBlock = el.closest('pre');
    unique.add(codeBlock && document.body.contains(codeBlock) ? codeBlock : el);
  }
  const list = Array.from(unique);
  return list.filter((el) => !list.some((other) => other !== el && other.contains(el)));
}

function shouldCollectTextNode(node: Text, options: CollectOptions): boolean {
  if (options.skipNodes?.has(node)) return false;
  if (options.prompt === undefined) return true;
  const marker = getNodeMarker(node);
  if (!marker) return true;
  if (node.data === marker.lastWritten) {
    if (marker.phase === 'final' && marker.prompt === options.prompt) return false;
    restoreMarkedNode(node, options.beforeMutate);
    return true;
  }
  clearNodeMarker(node);
  return true;
}

export function collectPageText(document: Document, options: CollectOptions = {}): PageText {
  const translateCodeBlocks = options.translateCodeBlocks ?? true;
  const idPrefix = options.idPrefix ?? '';
  const units: Unit[] = [];
  const nodes = new Map<string, TextSnapshot>();
  if (!document.body) return { units, nodes };
  const roots = normalizeRoots(document, options.roots);
  if (!roots.length) return { units, nodes };

  const siblingIndices = new Map<Element, number>();
  const processedCode = new Set<Element>();
  const seenTextNodes = new Set<Text>();
  let block: Element | null = null;
  let pending: TextSnapshot[] = [];

  const add = (parts: TextSnapshot[], kind: Unit['kind']) => {
    const original = parts.map((part) => part.original).join('');
    if (!original.trim()) return;
    const id = `${idPrefix}${units.length}`;
    const grouped = parts.length > 1;
    const text = grouped ? JSON.stringify(parts.map((part) => part.original)) : original;
    const parent = parts[0]!.node.parentElement!;
    const root = parent.closest('pre') ?? parent.closest(DOM_TRANSLATION.blockOwnerSelector) ?? document.body;
    const html = simplifiedHtml(
      root,
      parts.map((part) => part.node),
    );
    const { path, ancestors } = domAncestry(root, document.body, siblingIndices);
    const hasSemanticAncestors = ancestors.some(Boolean);
    units.push({
      id,
      text,
      kind,
      html,
      ...(grouped ? { grouped } : {}),
      ...(path.length ? { path } : {}),
      ...(hasSemanticAncestors ? { ancestors } : {}),
    });
    nodes.set(id, grouped ? { node: parts[0]!.node, original: text, parts } : parts[0]!);
  };
  const flush = () => {
    add(pending, 'text');
    pending = [];
    block = null;
  };
  const visible = (parent: Element) => {
    let element: Element | null = parent;
    let child: Element | null = null;
    while (element) {
      const style = document.defaultView?.getComputedStyle(element);
      if (style?.display === 'none' || style?.opacity === '0' || style?.contentVisibility === 'hidden') return false;
      if (element === parent && (style?.visibility === 'hidden' || style?.visibility === 'collapse')) return false;
      if (element.matches('details:not([open])') && (!child || child !== element.querySelector(':scope > summary')))
        return false;
      child = element;
      element = element.parentElement;
    }
    return true;
  };

  for (const walkRoot of roots) {
    const walker = document.createTreeWalker(walkRoot, NodeFilter.SHOW_TEXT);
    let current: Node | null;
    while ((current = walker.nextNode())) {
      const node = current as Text;
      if (seenTextNodes.has(node)) continue;
      seenTextNodes.add(node);
      const parent = node.parentElement;
      if (!parent) continue;
      const codeBlock = parent.closest('pre');
      if (codeBlock) {
        if (!translateCodeBlocks) continue;
        if (processedCode.has(codeBlock)) continue;
        processedCode.add(codeBlock);
        flush();
        if (codeBlock.closest(DOM_TRANSLATION.excludedSelector) || !visible(codeBlock)) continue;
        const codeWalker = document.createTreeWalker(codeBlock, NodeFilter.SHOW_TEXT);
        const parts: TextSnapshot[] = [];
        let codeNode: Node | null;
        while ((codeNode = codeWalker.nextNode())) {
          const textNode = codeNode as Text;
          seenTextNodes.add(textNode);
          const codeParent = textNode.parentElement;
          if (!codeParent || codeParent.closest(DOM_TRANSLATION.excludedSelector) || !visible(codeParent)) continue;
          if (!shouldCollectTextNode(textNode, options)) continue;
          parts.push({ node: textNode, original: textNode.data });
        }
        if (!parts.length) continue;
        if (parts.length <= 1) {
          add(parts, 'code');
        } else {
          const lineGroups = splitCodePartsByLine(codeBlock, parts);
          if (lineGroups.length <= 1) {
            add(lineGroups[0] ?? parts, 'code');
          } else {
            for (const group of lineGroups) {
              const lineText = group.map((part) => part.original).join('');
              if (!lineText.trim()) continue;
              add(group, 'code');
            }
          }
        }
        continue;
      }
      if (parent.closest(DOM_TRANSLATION.excludedSelector) || !visible(parent)) continue;
      if (!shouldCollectTextNode(node, options)) continue;
      const owner = parent.closest(DOM_TRANSLATION.blockOwnerSelector) ?? document.body;
      if (owner !== block) flush();
      block = owner;
      pending.push({ node, original: node.data });
    }
    flush();
  }
  return { units, nodes };
}

export function applyTranslation(
  snapshot: TextSnapshot,
  translated: string,
  replacePreview = false,
  options?: ApplyOptions,
): boolean {
  const writeData = (node: Text, value: string) => {
    if (node.data === value) return;
    if (options?.beforeMutate) options.beforeMutate(() => (node.data = value));
    else node.data = value;
  };
  const canWrite = (part: TextSnapshot) =>
    part.node.isConnected && part.node.data === (replacePreview ? part.translated : part.original);
  if (snapshot.parts) {
    let values: unknown;
    try {
      values = JSON.parse(translated);
    } catch {
      return false;
    }
    if (
      !Array.isArray(values) ||
      values.length !== snapshot.parts.length ||
      !values.every((value) => typeof value === 'string')
    )
      return false;
    const segments = values as string[];
    if (!snapshot.parts.every(canWrite)) return false;
    snapshot.parts.forEach((part, index) => {
      const next = segments[index]!;
      part.translated = next;
      writeData(part.node, next);
      if (options?.prompt !== undefined)
        markTranslatedNode(part.node, part.original, next, options.prompt, options.phase);
    });
    snapshot.translated = translated;
    return true;
  }
  if (!canWrite(snapshot)) return false;
  writeData(snapshot.node, translated);
  snapshot.translated = translated;
  if (options?.prompt !== undefined)
    markTranslatedNode(snapshot.node, snapshot.original, translated, options.prompt, options.phase);
  return true;
}

export function restoreTranslation(snapshot: TextSnapshot, beforeMutate?: (fn: () => void) => void): boolean {
  if (snapshot.parts) {
    let restored = false;
    for (const part of snapshot.parts) restored = restoreTranslation(part, beforeMutate) || restored;
    return restored;
  }
  clearNodeMarker(snapshot.node);
  if (!snapshot.node.isConnected || snapshot.translated === undefined || snapshot.node.data !== snapshot.translated)
    return false;
  if (snapshot.node.data !== snapshot.original) {
    if (beforeMutate) beforeMutate(() => (snapshot.node.data = snapshot.original));
    else snapshot.node.data = snapshot.original;
  }
  return true;
}
