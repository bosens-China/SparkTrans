import { z } from 'zod';
import type { Unit } from '@/src/shared/types';
import { codeIsSafe } from './code-safety';

const translation = z.object({ id: z.string(), translation: z.string() });

export function parseTranslations(response: string, units: Unit[]): Map<string, string> {
  const expected = new Set(units.map((unit) => unit.id));
  const result = new Map<string, string>();
  for (const line of response.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new Error('模型返回了无效的 JSONL。');
    }
    const item = translation.safeParse(json);
    if (!item.success || !expected.has(item.data.id) || result.has(item.data.id)) {
      throw new Error('模型返回的翻译标识无效或重复。');
    }
    const original = units.find((unit) => unit.id === item.data.id)!;
    const markers = original.text.match(/⟦SPARK_NODE_\d+⟧/g);
    if (markers) {
      const translatedMarkers = item.data.translation.match(/⟦SPARK_NODE_\d+⟧/g) ?? [];
      if (
        JSON.stringify(markers) !== JSON.stringify(translatedMarkers) ||
        !item.data.translation.startsWith(markers[0]!) ||
        !item.data.translation.endsWith(markers.at(-1)!)
      ) {
        throw new Error('模型未保留页面节点标记。');
      }
    }
    if (original.kind === 'code' && !codeIsSafe(original.text, item.data.translation))
      throw new Error('代码结构发生变化，已保留原文。');
    result.set(item.data.id, item.data.translation);
  }
  if (result.size !== expected.size) throw new Error('模型返回的翻译不完整。');
  return result;
}
