import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { listUsage, localDay, recordUsage } from '@/src/services/usage';

it('records token use by local day and model', async () => {
  await recordUsage('example-model', 12, 5, true);
  const records = await listUsage();
  expect(
    records.some(
      (r) =>
        r.day === localDay(new Date()) &&
        r.model === 'example-model' &&
        r.input === 12 &&
        r.output === 5 &&
        r.estimated,
    ),
  ).toBe(true);
  await recordUsage('example-model', 0, 0, false, true);
  const hits = await listUsage();
  expect(hits.some((r) => r.cacheHit && r.input === 0 && r.output === 0)).toBe(true);
});
