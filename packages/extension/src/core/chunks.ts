import type { TranslationMode, Unit } from '@/src/shared/types';

import { renderUnitHtml, semanticStack, sharedDepth, type SemanticAncestor } from './html';

export interface Partition {
  batches: Unit[][];
  oversized: Unit[];
}

interface MeasuredUnit {
  unit: Unit;
  size: number;
  // Length of the rendered group prefix ending here, including all closing tags.
  end: number;
}

function rangeSize(first: MeasuredUnit, last: MeasuredUnit): number {
  return first.size + last.end - first.end;
}

// An ancestor on its own contributes "<tag>\n" before and "\n</tag>" after a unit.
function wrapperSize(tag: string): number {
  return 2 * tag.length + 7;
}

export function partitionUnits(
  units: Unit[],
  maxLength: number,
  mode: TranslationMode = 'one_click',
  articleUnits = units,
): Partition {
  if (!Number.isFinite(maxLength) || maxLength < 1) throw new Error('Invalid chunk size');
  const requested = new Set(units.map((unit) => unit.id));
  const oversized: Unit[] = [];
  const batches: Unit[][] = [];
  const html = mode === 'one_click';
  let group: MeasuredUnit[] = [];
  let previousStack: SemanticAncestor[] = [];
  const flush = () => {
    if (group.length)
      batches.push(...partitionByTree(group, maxLength).map((batch) => batch.map((entry) => entry.unit)));
    group = [];
    previousStack = [];
  };
  for (const unit of articleUnits) {
    if (!requested.has(unit.id)) {
      if (mode === 'immersive') flush();
      continue;
    }
    const stack = html ? semanticStack(unit) : [];
    const size = html
      ? renderUnitHtml(unit).length + stack.reduce((sum, { tag }) => sum + wrapperSize(tag), 0)
      : unit.text.length;
    if (size > maxLength) {
      oversized.push(unit);
      if (!html) flush();
      continue;
    }
    const previous = group.at(-1);
    let end = (previous?.end ?? 0) + size;
    if (html && previous) {
      end++; // newline between adjacent units
      const common = sharedDepth(previousStack, stack);
      for (let depth = 0; depth < common; depth++) end -= wrapperSize(stack[depth]!.tag);
    }
    group.push({ unit, size, end });
    previousStack = stack;
  }
  flush();
  return { batches, oversized };
}

function partitionByTree(units: MeasuredUnit[], maxLength: number, depth = 0): MeasuredUnit[][] {
  if (units.length <= 1 || rangeSize(units[0]!, units.at(-1)!) <= maxLength) {
    return [units];
  }
  const hasDeeperPath = units.some(({ unit }) => (unit.path?.length ?? 0) > depth);
  if (!hasDeeperPath) {
    return packBlocks(
      units.map((unit) => [unit]),
      maxLength,
    );
  }

  // Group contiguous units by their branch under the ancestor at `depth` while preserving document order.
  const runs: MeasuredUnit[][] = [];
  let currentRun: MeasuredUnit[] = [];
  let currentKey: number | undefined;
  for (const entry of units) {
    const key = entry.unit.path?.[depth];
    if (currentRun.length && key !== currentKey) {
      runs.push(currentRun);
      currentRun = [];
    }
    currentKey = key;
    currentRun.push(entry);
  }
  if (currentRun.length) runs.push(currentRun);

  if (runs.length === 1) {
    return partitionByTree(runs[0]!, maxLength, depth + 1);
  }

  // Split at the highest-level parent boundary first: adjacent fitting siblings pack together,
  // while an oversized sibling is split recursively on its own without borrowing into neighbors.
  const batches: MeasuredUnit[][] = [];
  let fittingRuns: MeasuredUnit[][] = [];
  const flushFitting = () => {
    if (!fittingRuns.length) return;
    batches.push(...packBlocks(fittingRuns, maxLength));
    fittingRuns = [];
  };

  for (const run of runs) {
    if (rangeSize(run[0]!, run.at(-1)!) <= maxLength) {
      fittingRuns.push(run);
    } else {
      flushFitting();
      batches.push(...partitionByTree(run, maxLength, depth + 1));
    }
  }
  flushFitting();
  return batches;
}

function packBlocks(blocks: MeasuredUnit[][], maxLength: number): MeasuredUnit[][] {
  const allUnits = blocks.flat();
  if (blocks.length <= 1 || rangeSize(allUnits[0]!, allUnits.at(-1)!) <= maxLength) {
    return [allUnits];
  }

  const batches: MeasuredUnit[][] = [];
  const last = allUnits.at(-1)!;
  let batch: MeasuredUnit[] = [];
  let remainingBatches = Math.ceil(rangeSize(allUnits[0]!, last) / maxLength);
  for (const block of blocks) {
    const first = batch[0];
    if (first) {
      const nextSize = rangeSize(first, block.at(-1)!);
      const batchSize = rangeSize(first, batch.at(-1)!);
      const ideal = rangeSize(first, last) / remainingBatches;
      const restFits = remainingBatches > 1 && rangeSize(block[0]!, last) <= (remainingBatches - 1) * maxLength;
      if (nextSize > maxLength || (restFits && batchSize >= ideal)) {
        batches.push(batch);
        remainingBatches = Math.max(1, remainingBatches - 1);
        batch = [];
      }
    }
    for (const entry of block) batch.push(entry);
  }

  if (batch.length > 0) batches.push(batch);
  return batches;
}
