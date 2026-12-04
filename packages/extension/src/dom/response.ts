import { z } from 'zod';
import { htmlTargetId } from '@/src/core/html';
import type { Unit } from '@/src/shared/types';

const translationLine = z.union([
  z.object({ id: z.string(), value: z.string() }),
  z.object({ id: z.string(), skip: z.literal(true) }),
]);

type SegmentGroup = {
  unit: Unit;
  source: string[];
  values: string[];
  received: number;
};

const isFenceLine = (trimmed: string): boolean => /^```[a-zA-Z0-9_-]*$/.test(trimmed);

export interface ParsedTranslationLine {
  id: string;
  translation: string;
}

export function hasTranslationContent(response: string): boolean {
  return response.split('\n').some((rawLine) => {
    const trimmed = rawLine.trim();
    return Boolean(trimmed) && !isFenceLine(trimmed);
  });
}

function resultText(group: SegmentGroup): string {
  const { unit, values } = group;
  return unit.grouped ? JSON.stringify(values) : values[0]!;
}

export class JsonlTranslationStream {
  private readonly groups: SegmentGroup[];
  private readonly targets = new Map<string, { group: SegmentGroup; index: number }>();
  private readonly seen = new Set<string>();
  private readonly results = new Map<string, string>();
  private buffer = '';
  private cumulativeLength = 0;

  constructor(units: Unit[]) {
    this.groups = units.map((unit) => {
      const source: string[] = unit.grouped ? JSON.parse(unit.text) : [unit.text];
      const group = { unit, source, values: [...source], received: 0 };
      source.forEach((_, index) => this.targets.set(htmlTargetId(unit.id, String(index)), { group, index }));
      return group;
    });
  }

  private consumeLine(rawLine: string, strict: boolean): SegmentGroup | null {
    const trimmed = rawLine.trim();
    if (!trimmed || isFenceLine(trimmed)) return null;
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      if (strict) throw new Error('模型返回了无效的 JSONL。');
      return null;
    }
    const item = translationLine.safeParse(json);
    if (!item.success || this.seen.has(item.data.id)) return null;
    const target = this.targets.get(item.data.id);
    if (!target) return null;
    this.seen.add(item.data.id);
    const { group, index } = target;
    if ('value' in item.data) group.values[index] = item.data.value;
    group.received++;
    return group;
  }

  private preview(line: string): ParsedTranslationLine | null {
    const group = this.consumeLine(line, false);
    if (!group) return null;
    const translation = resultText(group);
    this.results.set(group.unit.id, translation);
    return { id: group.unit.id, translation };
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
      const item = this.preview(line);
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
    const item = this.preview(trimmed);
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
    for (const group of this.groups) {
      completeResults.set(group.unit.id, group.received ? resultText(group) : group.unit.text);
    }
    return completeResults;
  }

  getResults(): Map<string, string> {
    return new Map(this.results);
  }

  reset(): void {
    for (const group of this.groups) {
      group.values = [...group.source];
      group.received = 0;
    }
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
