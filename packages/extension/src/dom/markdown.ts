import { Marked, type TokenizerExtension } from 'marked';
import type { Unit } from '@/src/shared/types';

export const mathBlockTokenizer: TokenizerExtension = {
  name: 'mathBlock',
  level: 'block',
  start(src) {
    return src.match(/^ {0,3}(?:\$\$|\\\[)/m)?.index;
  },
  tokenizer(src) {
    const match =
      /^ {0,3}\$\$([\s\S]+?)\$\$(?:[ \t]*\n+|[ \t]*$)/.exec(src) ??
      /^ {0,3}\\\[([\s\S]+?)\\\](?:[ \t]*\n+|[ \t]*$)/.exec(src);
    if (match) return { type: 'mathBlock', raw: match[0], text: match[1]!.trim() };
  },
};

const blockParser = new Marked({ gfm: true, extensions: [mathBlockTokenizer] });

export function markdownUnits(markdown: string): Unit[] {
  const units: Unit[] = [];
  const section = [0, 0, 0, 0, 0, 0];
  let blockIndex = 0;
  for (const token of blockParser.lexer(markdown.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, ''))) {
    if (token.type === 'space') {
      const previous = units.at(-1);
      if (previous) previous.text += token.raw;
      continue;
    }
    if (token.type === 'heading') {
      const level = token.depth - 1;
      section[level] = section[level]! + 1;
      section.fill(0, level + 1);
      blockIndex = 0;
    }
    units.push({
      id: String(units.length),
      text: token.raw,
      kind: token.type === 'code' ? 'code' : 'text',
      path: [...section, blockIndex++],
    });
  }
  return units;
}
