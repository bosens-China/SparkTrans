import type { TaskDeltaEvent, TranslationProgress, Unit } from '@/src/shared/types';

export const TITLE_UNIT_ID = '__title__';

const OPEN_TITLE_TAG = '<spark-title>';
const CLOSE_TITLE_TAG = '</spark-title>';
const COMPLETE_TITLE_RE = /^\s*<spark-title>([\s\S]*?)<\/spark-title>[ \t]*(?:\r?\n)*/i;
const PARTIAL_OPEN_RE = /^\s*<[^>]*$/;
const OPEN_START_RE = /^\s*<spark-title>([\s\S]*)$/i;
const IMG_PLACEHOLDER_STREAM_RE = /(?:https?:\/\/)?(?:\.?\/)?spark-img-(\d+)(?=\D)/gi;
const IMG_PLACEHOLDER_FINAL_RE = /(?:https?:\/\/)?(?:\.?\/)?spark-img-(\d+)\b/gi;
const HTML_IMG_SRC_RE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi;

export interface ProtectedMarkdown {
  text: string;
  urls: string[];
}

export interface ExtractedTranslatedTitle {
  title?: string;
  body: string;
  titlePending: boolean;
}

/** Creates a synthetic leading unit so batch 0 translates the page title via `<spark-title>`. */
export function buildTitleUnit(title: string, path?: number[]): Unit {
  const safe = title.trim().replace(/<\/?spark-title\s*>/gi, (tag) => tag.replace('<', '＜').replace('>', '＞'));
  return {
    id: TITLE_UNIT_ID,
    text: `${OPEN_TITLE_TAG}${safe}${CLOSE_TITLE_TAG}\n\n`,
    kind: 'text',
    path: path ? [...path] : [0, 0, 0, 0, 0, 0, 0],
  };
}

/** Strips trailing characters that look like an incomplete `</spark-title>` tag while streaming. */
function trimPartialCloseTag(text: string): string {
  const lt = text.lastIndexOf('<');
  if (lt === -1) return text;
  const tail = text.slice(lt).toLowerCase();
  if (CLOSE_TITLE_TAG.startsWith(tail)) return text.slice(0, lt);
  return text;
}

/** Extracts translated `<spark-title>...</spark-title>` from the head of immersive output. */
export function extractTranslatedTitle(raw: string, streaming = false): ExtractedTranslatedTitle {
  if (!raw) return { body: '', titlePending: false };
  const complete = COMPLETE_TITLE_RE.exec(raw);
  if (complete) {
    return {
      title: complete[1]!.trim() || undefined,
      body: raw.slice(complete[0].length),
      titlePending: false,
    };
  }
  if (streaming) {
    const trimmedStart = raw.trimStart().toLowerCase();
    if (trimmedStart.startsWith('<') && OPEN_TITLE_TAG.startsWith(trimmedStart) && PARTIAL_OPEN_RE.test(raw)) {
      return { body: '', titlePending: true };
    }
    const open = OPEN_START_RE.exec(raw);
    if (open) {
      const partial = trimPartialCloseTag(open[1]!).trim();
      return {
        title: partial || undefined,
        body: '',
        titlePending: true,
      };
    }
  }
  return { body: raw, titlePending: false };
}

function findMatchingBracket(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseImageDestination(
  src: string,
  openParen: number,
): { urlStart: number; urlEnd: number; closeParen: number } | null {
  let i = openParen + 1;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  if (i >= src.length) return null;

  let urlStart: number;
  let urlEnd: number;
  if (src[i] === '<') {
    urlStart = i + 1;
    const gt = src.indexOf('>', urlStart);
    if (gt === -1) return null;
    urlEnd = gt;
    i = gt + 1;
  } else {
    urlStart = i;
    let parenDepth = 0;
    while (i < src.length) {
      const ch = src[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') break;
      if (ch === '(') parenDepth++;
      else if (ch === ')') {
        if (parenDepth === 0) break;
        parenDepth--;
      }
      i++;
    }
    urlEnd = i;
  }

  // Skip optional image title like `"caption"` or `'caption'` before `)`.
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  if (i < src.length && (src[i] === '"' || src[i] === "'")) {
    const quote = src[i]!;
    i++;
    while (i < src.length && src[i] !== quote) {
      if (src[i] === '\\') i++;
      i++;
    }
    if (i < src.length) i++;
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  }
  if (src[i] !== ')') return null;
  return { urlStart, urlEnd, closeParen: i };
}

function replaceImagesInLine(line: string, register: (url: string) => string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    // Skip inline code spans (`...`).
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks++;
      const fence = '`'.repeat(ticks);
      const end = line.indexOf(fence, i + ticks);
      if (end === -1) {
        out += line.slice(i);
        break;
      }
      out += line.slice(i, end + ticks);
      i = end + ticks;
      continue;
    }

    // Match Markdown image: `![alt](url)`
    if (line[i] === '!' && line[i + 1] === '[') {
      const closeBracket = findMatchingBracket(line, i + 1);
      if (closeBracket !== -1 && line[closeBracket + 1] === '(') {
        const dest = parseImageDestination(line, closeBracket + 1);
        if (dest && dest.urlEnd > dest.urlStart) {
          const url = line.slice(dest.urlStart, dest.urlEnd);
          const placeholder = register(url);
          out += line.slice(i, dest.urlStart) + placeholder + line.slice(dest.urlEnd, dest.closeParen + 1);
          i = dest.closeParen + 1;
          continue;
        }
      }
    }

    // Match inline HTML `<img ... src="...">`
    if (line[i] === '<' && line.slice(i, i + 4).toLowerCase() === '<img') {
      const gt = line.indexOf('>', i);
      if (gt !== -1) {
        const tag = line.slice(i, gt + 1);
        out += tag.replace(HTML_IMG_SRC_RE, (_m, prefix: string, quote: string, url: string) => {
          return `${prefix}${quote}${register(url)}${quote}`;
        });
        i = gt + 1;
        continue;
      }
    }

    out += line[i]!;
    i++;
  }
  return out;
}

/** Replaces Markdown and HTML image URLs outside code blocks with compact `spark-img-N` tokens. */
export function protectMarkdownImages(markdown: string): ProtectedMarkdown {
  const urls: string[] = [];
  const indexByUrl = new Map<string, number>();
  return { text: protectWithRegistry(markdown, urls, indexByUrl), urls };
}

function protectWithRegistry(markdown: string, urls: string[], indexByUrl: Map<string, number>): string {
  const register = (url: string): string => {
    const trimmed = url.trim();
    if (!trimmed || /^spark-img-\d+$/i.test(trimmed)) return url;
    let idx = indexByUrl.get(trimmed);
    if (idx === undefined) {
      idx = urls.length;
      urls.push(trimmed);
      indexByUrl.set(trimmed, idx);
    }
    return `spark-img-${idx}`;
  };

  const lines = markdown.split('\n');
  let fenceChar = '';
  let fenceLen = 0;
  const resultLines = lines.map((line) => {
    const fenceMatch = /^ {0,3}(?:(`{3,})[^`]*$|(~{3,}))/.exec(line);
    if (fenceMatch) {
      const marker = (fenceMatch[1] ?? fenceMatch[2])!;
      if (!fenceChar) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^ {0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      return line;
    }
    if (fenceChar) return line;
    return replaceImagesInLine(line, register);
  });

  return resultLines.join('\n');
}

/** Protects image URLs across an immersive translation batch while preserving unit boundaries. */
export function protectImmersiveBatch(batch: Unit[]): { units: Unit[]; urls: string[] } {
  const urls: string[] = [];
  const indexByUrl = new Map<string, number>();
  const units = batch.map((unit) => {
    if (unit.kind === 'code') return unit;
    const text = protectWithRegistry(unit.text, urls, indexByUrl);
    return text === unit.text ? unit : { ...unit, text };
  });
  return { units, urls };
}

/** Restores `spark-img-N` tokens back to their exact original image URLs. */
export function restoreMarkdownImages(markdown: string, urls: readonly string[], streaming = false): string {
  if (!urls.length || !/spark-img-/i.test(markdown)) return markdown;
  const pattern = streaming ? IMG_PLACEHOLDER_STREAM_RE : IMG_PLACEHOLDER_FINAL_RE;
  return markdown.replace(pattern, (match, rawIdx: string) => {
    const idx = Number(rawIdx);
    return Number.isInteger(idx) && idx >= 0 && idx < urls.length ? urls[idx]! : match;
  });
}

/**
 * Assembles immersive translation output in contiguous document order during streaming
 * so concurrent later batches never render ahead and push the reader's viewport down.
 */
export function assembleImmersiveTranslation(
  units: readonly Unit[],
  progress: TranslationProgress,
  running: boolean,
): ExtractedTranslatedTitle {
  if (!running) {
    const hasTitleResult = TITLE_UNIT_ID in progress.results;
    const activeUnits = hasTitleResult ? units : units.filter((unit) => unit.id !== TITLE_UNIT_ID);
    const raw = activeUnits.map((unit) => progress.results[unit.id] ?? unit.text).join('');
    return extractTranslatedTitle(raw, false);
  }

  let raw = '';
  const streaming = progress.streaming;
  for (const unit of units) {
    if (unit.id in progress.results) {
      raw += progress.results[unit.id]!;
      continue;
    }
    if (streaming && unit.id in streaming) {
      raw += streaming[unit.id]!;
      break;
    }
    if (unit.id === TITLE_UNIT_ID) continue;
    break;
  }
  return extractTranslatedTitle(raw, true);
}

/** Merges streaming chunks monotonically so late snapshots never rewind longer streamed text. */
export function mergeStreamingMap(
  existing: Record<string, string> | undefined,
  incoming: Record<string, string> | undefined,
): Record<string, string> {
  const merged = { ...existing };
  if (!incoming) return merged;
  for (const [id, text] of Object.entries(incoming)) {
    if (!(id in merged) || text.length >= (merged[id]?.length ?? 0)) merged[id] = text;
  }
  return merged;
}

/** Applies an incoming `TASK_DELTA` event onto the current reader progress state. */
export function applyTaskDelta(current: TranslationProgress, delta: TaskDeltaEvent): TranslationProgress {
  return {
    ...current,
    status: delta.status,
    total: delta.total,
    completed: delta.completed,
    unitTotal: delta.unitTotal ?? current.unitTotal,
    unitCompleted: delta.unitCompleted ?? current.unitCompleted,
    percent: delta.percent ?? current.percent,
    tokensPerSec: delta.tokensPerSec ?? current.tokensPerSec,
    results: delta.results ? { ...current.results, ...delta.results } : current.results,
    streaming: mergeStreamingMap(current.streaming, delta.streaming),
    ...(delta.error !== undefined ? { error: delta.error } : {}),
    ...(delta.failed ? { failed: [...new Set([...current.failed, ...delta.failed])] } : {}),
  };
}
