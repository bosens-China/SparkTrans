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
