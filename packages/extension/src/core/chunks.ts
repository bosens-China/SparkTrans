import type { TranslationMode, Unit } from '@/src/shared/types';

import { renderUnitHtml } from './html';

export interface Partition {
  batches: Unit[][];
  oversized: Unit[];
}

function unitCost(unit: Unit, mode: TranslationMode): number {
  return mode === 'immersive' ? unit.text.length : renderUnitHtml(unit).length + 1;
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
  let group: { unit: Unit; size: number }[] = [];
  for (const unit of articleUnits) {
    const size = unitCost(unit, mode);
    if (requested.has(unit.id) && size <= maxLength) {
      group.push({ unit, size });
      continue;
    }
    if (requested.has(unit.id)) oversized.push(unit);
    if (mode === 'immersive' && group.length) {
      batches.push(...balanceBatches(group, maxLength));
      group = [];
    }
  }
  if (group.length) batches.push(...balanceBatches(group, maxLength));
  return { batches, oversized };
}

function balanceBatches(valid: { unit: Unit; size: number }[], maxLength: number): Unit[][] {
  const totalSize = valid.reduce((sum, entry) => sum + entry.size, 0);
  if (totalSize <= maxLength) {
    return [valid.map((entry) => entry.unit)];
  }

  const batches: Unit[][] = [];
  let remainingSize = totalSize;
  let remainingBatches = Math.ceil(totalSize / maxLength);
  let batch: Unit[] = [];
  let batchSize = 0;

  for (const entry of valid) {
    if (batch.length > 0) {
      const nextSize = batchSize + entry.size;
      const ideal = remainingSize / Math.max(1, remainingBatches);
      const restAfterCurrent = remainingSize - batchSize;
      const fitsRemaining = remainingBatches > 1 && restAfterCurrent <= (remainingBatches - 1) * maxLength;
      if (nextSize > maxLength || (fitsRemaining && batchSize >= ideal)) {
        batches.push(batch);
        remainingSize -= batchSize;
        remainingBatches = Math.max(1, remainingBatches - 1);
        batch = [];
        batchSize = 0;
      }
    }
    batch.push(entry.unit);
    batchSize += entry.size;
  }

  if (batch.length > 0) batches.push(batch);
  return batches;
}
