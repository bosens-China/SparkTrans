export interface NodeTranslationRecord {
  original: string;
  lastWritten: string;
  phase: 'preview' | 'final';
  prompt: string;
}

const translatedNodes = new WeakMap<Text, NodeTranslationRecord>();

export function markTranslatedNode(
  node: Text,
  original: string,
  lastWritten: string,
  prompt: string,
  phase: NodeTranslationRecord['phase'] = 'final',
): void {
  translatedNodes.set(node, { original, lastWritten, prompt, phase });
}

export function getNodeMarker(node: Text): NodeTranslationRecord | undefined {
  return translatedNodes.get(node);
}

export function clearNodeMarker(node: Text): void {
  translatedNodes.delete(node);
}

export function isNodeEffectivelyTranslated(node: Text, prompt: string): boolean {
  const record = translatedNodes.get(node);
  return Boolean(record?.phase === 'final' && node.data === record.lastWritten && record.prompt === prompt);
}

export function restoreMarkedNode(node: Text, beforeMutate?: (fn: () => void) => void): boolean {
  const record = translatedNodes.get(node);
  if (!record) return false;
  translatedNodes.delete(node);
  if (!node.isConnected || node.data !== record.lastWritten) return false;
  if (node.data !== record.original) {
    if (beforeMutate) beforeMutate(() => (node.data = record.original));
    else node.data = record.original;
  }
  return true;
}

export function restoreAllMarkedNodesIn(
  document: Document,
  root: Node | null,
  replayPrompt?: string,
): Array<{ node: Text; original: string; translated: string }> {
  const restored: Array<{ node: Text; original: string; translated: string }> = [];
  if (!root) return restored;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const node = current as Text;
    const record = translatedNodes.get(node);
    if (record && restoreMarkedNode(node) && record.phase === 'final' && record.prompt === replayPrompt) {
      restored.push({ node, original: record.original, translated: record.lastWritten });
    }
  }
  return restored;
}

export function hasEffectiveMarkedNodesIn(document: Document, root: Node | null, prompt: string): boolean {
  if (!root) return false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current: Node | null;
  while ((current = walker.nextNode())) {
    if (isNodeEffectivelyTranslated(current as Text, prompt)) return true;
  }
  return false;
}
