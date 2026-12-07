import type { Unit } from '@/src/shared/types';

export function markdownUnits(markdown: string): Unit[] {
  const parts: { text: string; kind: Unit['kind'] }[] = [];
  let buffer = '';
  let fence: string | null = null;
  let math: '$$' | '\\]' | null = null;
  let kind: Unit['kind'] = 'text';
  const flush = () => {
    if (buffer.trim()) parts.push({ text: buffer, kind });
    buffer = '';
  };
  let blankLines = 0;
  for (const line of markdown
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .split(/(?<=\n)/)) {
    if (!fence && !math && !line.trim()) {
      if (++blankLines > 1) continue;
    } else blankLines = 0;
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker && !fence && !math) {
      flush();
      fence = marker;
      kind = 'code';
      buffer += line;
      continue;
    }
    if (!fence && !math && /^\s*\$\$/.test(line) && (line.match(/\$\$/g)?.length ?? 0) === 1) math = '$$';
    else if (!fence && !math && /^\s*\\\[/.test(line) && !line.includes('\\]')) math = '\\]';
    else if (!fence && math && line.includes(math)) math = null;
    buffer += line;
    if (
      marker &&
      fence &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      line.slice(line.indexOf(marker) + marker.length).trim() === ''
    ) {
      fence = null;
      flush();
      kind = 'text';
    } else if (!fence && !math && !line.trim()) flush();
  }
  flush();
  const section = [0, 0, 0, 0, 0, 0];
  let blockIndex = 0;
  return parts.map((part, index) => {
    if (part.kind === 'text') {
      const heading = part.text.trimStart().match(/^(#{1,6})\s/);
      if (heading) {
        const level = heading[1]!.length - 1;
        section[level] = section[level]! + 1;
        for (let i = level + 1; i < section.length; i++) section[i] = 0;
        blockIndex = 0;
      }
    }
    return { id: String(index), ...part, path: [...section, blockIndex++] };
  });
}
