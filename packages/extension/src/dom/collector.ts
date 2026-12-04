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

const PLAIN_TEXT_CODE_LANGUAGES = new Set([
  'text',
  'plaintext',
  'txt',
  'plain',
  'none',
  'log',
  'output',
  'console',
  'raw',
]);

function detectCodeLanguage(codeBlock: Element): string | undefined {
  const code = codeBlock.querySelector('code');
  const attr = code?.getAttribute('data-language') ?? codeBlock.getAttribute('data-language');
  if (attr?.trim()) return attr.trim().toLowerCase();
  const classText = `${code?.className ?? ''} ${codeBlock.className ?? ''}`;
  const match = classText.match(/\b(?:language|lang)-([a-z0-9_+#-]+)\b/i);
  return match?.[1]?.toLowerCase();
}

function advanceBlockCommentState(text: string, initial: 'c' | 'html' | null): 'c' | 'html' | null {
  let state = initial;
  let quote: "'" | '"' | '`' | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (state === 'c') {
      if (ch === '*' && next === '/') {
        state = null;
        i++;
      }
      continue;
    }
    if (state === 'html') {
      if (text.startsWith('-->', i)) {
        state = null;
        i += 2;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '/' && next === '/') {
      const eol = text.indexOf('\n', i + 2);
      if (eol === -1) break;
      i = eol;
    } else if (ch === '/' && next === '*') {
      state = 'c';
      i++;
    } else if (text.startsWith('<!--', i)) {
      state = 'html';
      i += 3;
    }
  }
  return state;
}

function splitCodePartsByLine(
  codeBlock: Element,
  parts: TextSnapshot[],
  mergeBlockComments: boolean,
): TextSnapshot[][] {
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

  if (groups.length <= 1 || !mergeBlockComments) return groups;

  const merged: TextSnapshot[][] = [];
  let pendingGroup: TextSnapshot[] | null = null;
  let commentState: 'c' | 'html' | null = null;

  for (const group of groups) {
    const groupText = group.map((part) => part.original).join('');
    if (pendingGroup) {
      pendingGroup.push(...group);
      commentState = advanceBlockCommentState(groupText, commentState);
      if (commentState === null) {
        merged.push(pendingGroup);
        pendingGroup = null;
      }
      continue;
    }
    commentState = advanceBlockCommentState(groupText, null);
    if (commentState !== null) {
      pendingGroup = [...group];
    } else {
      merged.push(group);
    }
  }
  if (pendingGroup) merged.push(pendingGroup);
  return merged;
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
  const add = (parts: TextSnapshot[], kind: Unit['kind'], lang?: string) => {
    const original = parts.map((part) => part.original).join('');
    if (!original.trim() || (kind === 'text' && !/[\p{L}]/u.test(original))) return;
    if (parts.length > 1 && original.includes(DOM_TRANSLATION.nodeMarkerPrefix)) {
      if (kind === 'code') {
        unsupported.add(parts[0]!.node.parentElement!.closest('pre')!);
        return;
      }
      for (const part of parts) add([part], kind, lang);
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
    units.push({ id, text: marked, kind, ...(lang ? { lang } : {}) });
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
      const lang = detectCodeLanguage(codeBlock);
      const unitKind: Unit['kind'] = lang && PLAIN_TEXT_CODE_LANGUAGES.has(lang) ? 'text' : 'code';
      const unitLang = unitKind === 'code' ? lang : undefined;
      if (parts.length <= 1) {
        add(parts, unitKind, unitLang);
      } else {
        const lineGroups = splitCodePartsByLine(codeBlock, parts, unitKind === 'code');
        if (lineGroups.length <= 1) {
          add(lineGroups[0] ?? parts, unitKind, unitLang);
        } else {
          for (const group of lineGroups) {
            const lineText = group.map((part) => part.original).join('');
            if (!lineText.trim() || !/[\p{L}]/u.test(lineText)) continue;
            add(group, unitKind, unitLang);
          }
        }
      }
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

export function applyTranslation(snapshot: TextSnapshot, translated: string, replacePreview = false): boolean {
  const canWrite = (part: TextSnapshot) =>
    part.node.isConnected && part.node.data === (replacePreview ? part.translated : part.original);
  if (snapshot.parts) {
    const markers = [...translated.matchAll(/⟦SPARK_NODE_(\d+)⟧/g)];
    if (
      markers.length !== snapshot.parts.length + 1 ||
      markers.some((match, index) => Number(match[1]) !== index) ||
      markers[0]?.index !== 0 ||
      markers.at(-1)!.index! + markers.at(-1)![0].length !== translated.length
    )
      return false;
    if (!snapshot.parts.every(canWrite)) return false;
    snapshot.parts.forEach((part, index) => {
      const start = markers[index]!.index! + markers[index]![0].length;
      part.translated = translated.slice(start, markers[index + 1]!.index);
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
