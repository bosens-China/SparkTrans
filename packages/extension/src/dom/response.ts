import { z } from 'zod';
import type { Unit } from '@/src/shared/types';
import { codeIsSafe } from './code-safety';

const translatedItem = z.object({ id: z.string(), translation: z.string() });
const skippedItem = z.object({ id: z.string(), skip: z.literal(true) });
const translationLine = z.union([translatedItem, skippedItem]);

const isFenceLine = (trimmed: string): boolean => /^```[a-zA-Z0-9_-]*$/.test(trimmed);

export interface ParsedTranslationLine {
  id: string;
  translation: string;
}

function validateTranslationItem(
  json: unknown,
  unitMap: Map<string, Unit>,
  seen: Set<string>,
): { ok: true; id: string; translation: string } | { ok: false; error: string } {
  const item = translationLine.safeParse(json);
  if (!item.success || !unitMap.has(item.data.id) || seen.has(item.data.id)) {
    return { ok: false, error: '模型返回的翻译标识无效或重复。' };
  }
  const original = unitMap.get(item.data.id)!;
  if ('skip' in item.data && item.data.skip) {
    return { ok: true, id: item.data.id, translation: original.text };
  }
  const value = (item.data as z.infer<typeof translatedItem>).translation;
  const markers = original.text.match(/⟦SPARK_NODE_\d+⟧/g);
  if (markers) {
    const translatedMarkers = value.match(/⟦SPARK_NODE_\d+⟧/g) ?? [];
    if (
      JSON.stringify(markers) !== JSON.stringify(translatedMarkers) ||
      !value.startsWith(markers[0]!) ||
      !value.endsWith(markers.at(-1)!)
    ) {
      return { ok: false, error: '模型未保留页面节点标记。' };
    }
  }
  if (original.kind === 'code' && !codeIsSafe(original.text, value, original.lang)) {
    return { ok: false, error: '代码结构发生变化，已保留原文。' };
  }
  return { ok: true, id: item.data.id, translation: value };
}

/**
 * Stateful O(N) incremental parser for streaming JSONL translation output.
 */
export class JsonlTranslationStream {
  private readonly unitMap: Map<string, Unit>;
  private readonly seen = new Set<string>();
  private readonly results = new Map<string, string>();
  private buffer = '';
  private cumulativeLength = 0;

  constructor(units: Unit[]) {
    this.unitMap = new Map(units.map((unit) => [unit.id, unit]));
  }

  private consumeLine(rawLine: string, strict: boolean): ParsedTranslationLine | null {
    const trimmed = rawLine.trim();
    if (!trimmed || isFenceLine(trimmed)) return null;
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      if (strict) throw new Error('模型返回了无效的 JSONL。');
      return null;
    }
    const validated = validateTranslationItem(json, this.unitMap, this.seen);
    if (!validated.ok) return null;
    this.seen.add(validated.id);
    this.results.set(validated.id, validated.translation);
    return { id: validated.id, translation: validated.translation };
  }

  pushDelta(chunk: string): ParsedTranslationLine[] {
    if (chunk) {
      this.buffer += chunk;
      this.cumulativeLength += chunk.length;
    }
    const parsed: ParsedTranslationLine[] = [];
    while (true) {
      const newlineIdx = this.buffer.indexOf('\n');
      if (newlineIdx === -1) break;
      const line = this.buffer.slice(0, newlineIdx);
      this.buffer = this.buffer.slice(newlineIdx + 1);
      const item = this.consumeLine(line, false);
      if (item) parsed.push(item);
    }
    const tail = this.peekCompleteTail();
    if (tail) parsed.push(tail);
    return parsed;
  }

  pushCumulative(fullText: string): ParsedTranslationLine[] {
    if (fullText.length < this.cumulativeLength) {
      this.reset();
      return this.pushDelta(fullText);
    }
    return this.pushDelta(fullText.slice(this.cumulativeLength));
  }

  peekCompleteTail(): ParsedTranslationLine | null {
    const trimmed = this.buffer.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
    const item = this.consumeLine(trimmed, false);
    if (item) {
      this.buffer = '';
    }
    return item;
  }

  consumeStrict(response: string): Map<string, string> {
    this.reset();
    this.buffer = response;
    this.cumulativeLength = response.length;
    let parsedJsonCount = 0;
    let validCount = 0;

    const processStrictLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed || isFenceLine(trimmed)) return;
      parsedJsonCount++;
      if (this.consumeLine(trimmed, true)) validCount++;
    };

    while (true) {
      const newlineIdx = this.buffer.indexOf('\n');
      if (newlineIdx === -1) break;
      const line = this.buffer.slice(0, newlineIdx);
      this.buffer = this.buffer.slice(newlineIdx + 1);
      processStrictLine(line);
    }
    if (this.buffer.trim()) {
      processStrictLine(this.buffer);
      this.buffer = '';
    }
    if (parsedJsonCount > 0 && validCount === 0) {
      throw new Error('模型返回的翻译标识无效或重复。');
    }
    const completeResults = new Map<string, string>();
    for (const [id, unit] of this.unitMap) {
      completeResults.set(id, this.results.get(id) ?? unit.text);
    }
    return completeResults;
  }

  getResults(): Map<string, string> {
    return new Map(this.results);
  }

  reset(): void {
    this.seen.clear();
    this.results.clear();
    this.buffer = '';
    this.cumulativeLength = 0;
  }
}

export function parseTranslations(response: string, units: Unit[]): Map<string, string> {
  return new JsonlTranslationStream(units).consumeStrict(response);
}

export function parseStreamingTranslations(response: string, units: Unit[]): Map<string, string> {
  const stream = new JsonlTranslationStream(units);
  stream.pushDelta(response);
  return stream.getResults();
}
