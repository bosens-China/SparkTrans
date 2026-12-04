import { DOM_TRANSLATION } from '@/src/shared/constants';
import { simplifiedHtml } from './simplified-html';
import type { Unit } from '@/src/shared/types';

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

export function collectPageText(document: Document, options: CollectOptions = {}): PageText {
  const translateCodeBlocks = options.translateCodeBlocks ?? true;
  const units: Unit[] = [];
  const nodes = new Map<string, TextSnapshot>();
  if (!document.body) return { units, nodes };
  const processedCode = new Set<Element>();
  let block: Element | null = null;
  let pending: TextSnapshot[] = [];
  const add = (parts: TextSnapshot[], kind: Unit['kind']) => {
    const original = parts.map((part) => part.original).join('');
    if (!original.trim()) return;
    const id = String(units.length);
    const grouped = parts.length > 1;
    const text = grouped ? JSON.stringify(parts.map((part) => part.original)) : original;
    const parent = parts[0]!.node.parentElement!;
    const root = parent.closest('pre') ?? parent.closest(DOM_TRANSLATION.blockOwnerSelector) ?? document.body;
    const html = simplifiedHtml(
      root,
      parts.map((part) => part.node),
    );
    units.push({ id, text, kind, html, ...(grouped ? { grouped } : {}) });
    nodes.set(id, grouped ? { node: parts[0]!.node, original: text, parts } : parts[0]!);
  };
  const flush = () => {
    add(pending, 'text');
    pending = [];
    block = null;
  };
  const visible = (parent: Element) => {
    let element: Element | null = parent;
    while (element) {
      const style = document.defaultView?.getComputedStyle(element);
      if (style?.display === 'none' || style?.visibility === 'hidden') return false;
      element = element.parentElement;
    }
    return true;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const node = current as Text;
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
        const codeParent = textNode.parentElement;
        if (!codeParent || codeParent.closest(DOM_TRANSLATION.excludedSelector) || !visible(codeParent)) continue;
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
    const owner = parent.closest(DOM_TRANSLATION.blockOwnerSelector) ?? document.body;
    if (owner !== block) flush();
    block = owner;
    pending.push({ node, original: node.data });
  }
  flush();
  return { units, nodes };
}

export function applyTranslation(snapshot: TextSnapshot, translated: string, replacePreview = false): boolean {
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
      part.translated = segments[index]!;
      part.node.data = part.translated;
    });
    snapshot.translated = translated;
    return true;
  }
  if (!canWrite(snapshot)) return false;
  snapshot.node.data = translated;
  snapshot.translated = translated;
  return true;
}

export function restoreTranslation(snapshot: TextSnapshot): boolean {
  if (snapshot.parts) {
    let restored = false;
    for (const part of snapshot.parts) restored = restoreTranslation(part) || restored;
    return restored;
  }
  if (!snapshot.node.isConnected || snapshot.translated === undefined || snapshot.node.data !== snapshot.translated)
    return false;
  snapshot.node.data = snapshot.original;
  return true;
}
