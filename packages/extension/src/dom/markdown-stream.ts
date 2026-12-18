import { Marked } from 'marked';
import { mathBlockTokenizer } from './markdown';

const blockLexer = new Marked({ gfm: true, extensions: [mathBlockTokenizer] });
const FOOTNOTE_OR_REF_RE = /^ {0,3}\[[^\]]+\]:[ \t]/m;
const FENCE_OPEN_RE = /^ {0,3}(?:(`{3,})[^`]*$|(~{3,}))/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const TRAILING_INCOMPLETE_IMAGE_RE = /!\[[^\]]*(?:\]\([^)\n]*)?$/;
const TRAILING_INCOMPLETE_LINK_RE = /(?<!!)\[([^\]\n]+)\]\([^)\n]*$/;

export interface CompletedStreamMarkdown {
  text: string;
  hasOpenFence: boolean;
}

function countUnescaped(line: string, token: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') {
      i++;
      continue;
    }
    if (line.startsWith(token, i)) {
      count++;
      i += token.length - 1;
    }
  }
  return count;
}

function completeTrailingInline(line: string): string {
  // Suppress half-typed trailing images like `![alt](spark-img-` so the browser never fires a bogus request.
  let out = line.replace(TRAILING_INCOMPLETE_IMAGE_RE, '');
  // Show link label cleanly while the destination URL is still streaming.
  out = out.replace(TRAILING_INCOMPLETE_LINK_RE, '$1');

  const singleTicks = countUnescaped(out, '`');
  if (singleTicks % 2 === 1) {
    return `${out}\``;
  }

  // Only balance formatting markers outside inline code spans.
  const withoutCode = out.replace(/`[^`]*`/g, '');
  if (countUnescaped(withoutCode, '**') % 2 === 1) out += '**';
  if (countUnescaped(withoutCode, '~~') % 2 === 1) out += '~~';
  if (countUnescaped(withoutCode, '==') % 2 === 1) out += '==';
  return out;
}

/**
 * Stabilizes incomplete Markdown syntax at the streaming frontier so half-emitted
 * fences, images, links, math blocks, and inline marks do not flicker or break layout.
 */
export function completeStreamingMarkdown(markdown: string): CompletedStreamMarkdown {
  if (!markdown) return { text: '', hasOpenFence: false };

  const lines = markdown.split('\n');
  let fenceChar = '';
  let fenceLen = 0;
  let mathBlockOpen = false;

  for (const line of lines) {
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence) {
      const marker = (fence[1] ?? fence[2])!;
      if (!fenceChar) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        continue;
      }
      if (marker[0] === fenceChar && marker.length >= fenceLen && FENCE_CLOSE_RE.test(line)) {
        fenceChar = '';
        fenceLen = 0;
        continue;
      }
    }
    if (!fenceChar && /^ {0,3}\$\$[ \t]*$/.test(line)) {
      mathBlockOpen = !mathBlockOpen;
    }
  }

  if (fenceChar) {
    const closingFence = fenceChar.repeat(fenceLen);
    const suffix = markdown.endsWith('\n') ? closingFence : `\n${closingFence}`;
    return { text: markdown + suffix, hasOpenFence: true };
  }

  if (mathBlockOpen) {
    const suffix = markdown.endsWith('\n') ? '$$' : '\n$$';
    return { text: markdown + suffix, hasOpenFence: false };
  }

  const lastNewline = markdown.lastIndexOf('\n');
  const head = lastNewline === -1 ? '' : markdown.slice(0, lastNewline + 1);
  const tail = lastNewline === -1 ? markdown : markdown.slice(lastNewline + 1);
  return { text: head + completeTrailingInline(tail), hasOpenFence: false };
}

/**
 * Splits Markdown into independent top-level raw blocks for O(1) incremental streaming updates.
 * Returns `null` when cross-block footnote or reference definitions require whole-document parsing.
 */
export function splitIncrementalMarkdownBlocks(markdown: string): string[] | null {
  if (!markdown) return [];
  if (FOOTNOTE_OR_REF_RE.test(markdown)) return null;

  const blocks: string[] = [];
  for (const token of blockLexer.lexer(markdown)) {
    if (token.type === 'space') {
      if (blocks.length) blocks[blocks.length - 1] += token.raw;
      continue;
    }
    blocks.push(token.raw);
  }
  return blocks;
}
