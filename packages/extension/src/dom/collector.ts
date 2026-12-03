import { DOM_TRANSLATION } from '@/src/shared/constants';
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
  unsupportedCodeBlocks: number;
}
export interface CollectOptions {
  translateCodeBlocks?: boolean;
}

export function collectPageText(document: Document, options: CollectOptions = {}): PageText {
  const translateCodeBlocks = options.translateCodeBlocks ?? true;
  const units: Unit[] = [];
  const nodes = new Map<string, TextSnapshot>();
  if (!document.body) return { units, nodes, unsupportedCodeBlocks: 0 };
  const unsupported = new Set<Element>();
  const processedCode = new Set<Element>();
  let block: Element | null = null;
  let pending: TextSnapshot[] = [];
  const add = (parts: TextSnapshot[], kind: Unit['kind']) => {
    const original = parts.map((part) => part.original).join('');
    if (!original.trim() || (kind === 'text' && !/[\p{L}]/u.test(original))) return;
    if (parts.length > 1 && original.includes(DOM_TRANSLATION.nodeMarkerPrefix)) {
      if (kind === 'code') {
        unsupported.add(parts[0]!.node.parentElement!.closest('pre')!);
        return;
      }
      for (const part of parts) add([part], kind);
      return;
    }
    const id = String(units.length);
    const marked =
      parts.length === 1
        ? original
        : parts
            .map(
              (part, index) =>
                `${DOM_TRANSLATION.nodeMarkerPrefix}${index}${DOM_TRANSLATION.nodeMarkerSuffix}${part.original}`,
            )
            .join('') + `${DOM_TRANSLATION.nodeMarkerPrefix}${parts.length}${DOM_TRANSLATION.nodeMarkerSuffix}`;
    units.push({ id, text: marked, kind });
    nodes.set(id, parts.length === 1 ? parts[0]! : { node: parts[0]!.node, original: marked, parts });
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
    if (
      codeBlock &&
      !codeBlock.closest(
        '[hidden],[aria-hidden="true"],[contenteditable]:not([contenteditable="false" i]),[translate="no" i],.notranslate',
      )
    ) {
      if (!translateCodeBlocks) continue;
      if (processedCode.has(codeBlock)) continue;
      processedCode.add(codeBlock);
      flush();
      if (!visible(codeBlock)) continue;
      const codeWalker = document.createTreeWalker(codeBlock, NodeFilter.SHOW_TEXT);
      const parts: TextSnapshot[] = [];
      let codeNode: Node | null;
      while ((codeNode = codeWalker.nextNode()))
        parts.push({ node: codeNode as Text, original: (codeNode as Text).data });
      if (
        parts.some(
          (part) =>
            !part.node.parentElement ||
            part.node.parentElement.closest(DOM_TRANSLATION.codeProtectedAncestorSelector) ||
            !visible(part.node.parentElement),
        )
      ) {
        unsupported.add(codeBlock);
        continue;
      }
      add(parts, 'code');
      continue;
    }
    if (
      parent.closest(DOM_TRANSLATION.excludedSelector) ||
      !visible(parent) ||
      /^https?:\/\/\S+$/i.test(node.data.trim())
    )
      continue;
    const owner = parent.closest(DOM_TRANSLATION.blockOwnerSelector) ?? document.body;
    if (owner !== block) flush();
    block = owner;
    pending.push({ node, original: node.data });
  }
  flush();
  return { units, nodes, unsupportedCodeBlocks: unsupported.size };
}

export function applyTranslation(snapshot: TextSnapshot, translated: string): boolean {
  if (snapshot.parts) {
    const markers = [...translated.matchAll(/⟦SPARK_NODE_(\d+)⟧/g)];
    if (
      markers.length !== snapshot.parts.length + 1 ||
      markers.some((match, index) => Number(match[1]) !== index) ||
      markers[0]?.index !== 0 ||
      markers.at(-1)!.index! + markers.at(-1)![0].length !== translated.length
    )
      return false;
    if (snapshot.parts.some((part) => !part.node.isConnected || part.node.data !== part.original)) return false;
    snapshot.parts.forEach((part, index) => {
      const start = markers[index]!.index! + markers[index]![0].length;
      part.translated = translated.slice(start, markers[index + 1]!.index);
      part.node.data = part.translated;
    });
    snapshot.translated = translated;
    return true;
  }
  if (!snapshot.node.isConnected || snapshot.node.data !== snapshot.original) return false;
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
