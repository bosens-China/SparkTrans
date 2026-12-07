import type { Unit } from '@/src/shared/types';

export function htmlTargetId(unitId: string, localId: string): string {
  const base = encodeURIComponent(unitId);
  return localId === '0' ? base : `${base}/${localId}`;
}

export function renderUnitHtml(unit: Unit): string {
  if (unit.html) {
    // Only rewrite IDs in generated opening tags. Page text has already been escaped.
    return unit.html.replace(
      /(<[a-z][a-z0-9]* id=")(g?\d+)"/g,
      (_, open, id) => `${open}${htmlTargetId(unit.id, id)}"`,
    );
  }
  const tag = unit.kind === 'code' ? 'code' : 'p';
  const text = unit.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<${tag} id="${htmlTargetId(unit.id, '0')}">${text}</${tag}>`;
}

export interface SemanticAncestor {
  key: string;
  tag: string;
}

export function semanticStack(unit: Unit): SemanticAncestor[] {
  const stack: SemanticAncestor[] = [];
  unit.ancestors?.forEach((tag, depth) => {
    if (!tag) return;
    const key = unit.path ? unit.path.slice(0, depth + 1).join('.') : `d${depth}:${tag}`;
    stack.push({ key, tag });
  });
  return stack;
}

export function sharedDepth(left: SemanticAncestor[], right: SemanticAncestor[]): number {
  let depth = 0;
  while (
    depth < left.length &&
    depth < right.length &&
    left[depth]!.key === right[depth]!.key &&
    left[depth]!.tag === right[depth]!.tag
  )
    depth++;
  return depth;
}

export function renderBatchHtml(units: Unit[]): string {
  const lines: string[] = [];
  const openStack: SemanticAncestor[] = [];

  for (const unit of units) {
    const target = semanticStack(unit);
    const common = sharedDepth(openStack, target);
    while (openStack.length > common) {
      lines.push(`</${openStack.pop()!.tag}>`);
    }
    for (let i = common; i < target.length; i++) {
      const entry = target[i]!;
      openStack.push(entry);
      lines.push(`<${entry.tag}>`);
    }
    lines.push(renderUnitHtml(unit));
  }

  while (openStack.length > 0) {
    lines.push(`</${openStack.pop()!.tag}>`);
  }
  return lines.join('\n');
}
