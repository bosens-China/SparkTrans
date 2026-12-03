import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgeApp } from '../src/app';
import { createLogger } from '../src/logger';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-pairing-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function exchange(app: ReturnType<typeof createBridgeApp>['app'], code: string) {
  return app.request('/api/pairing/exchange', {
    method: 'POST',
    headers: { Origin: 'chrome-extension://ext-a', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

describe('startup numeric code pairing', () => {
  it('exchanges a code once even for simultaneous submissions, and prints a fresh code', async () => {
    const onPairingCodeChanged = vi.fn();
    const { app, store, pairing } = createBridgeApp({
      dataDir: await makeTempDir(),
      logger: createLogger({ level: 'error' }),
      onPairingCodeChanged,
    });
    const code = pairing.currentCode;
    expect(code).toMatch(/^\d{8}$/);
    const formatted = `${code.slice(0, 4)}-${code.slice(4)} `;
    const responses = await Promise.all([exchange(app, formatted), exchange(app, code)]);
    expect(responses.map((res) => res.status).sort()).toEqual([200, 401]);
    const key = await store.getPairingKey();
    expect(await responses.find((res) => res.ok)!.json()).toMatchObject({ data: { pairingKey: key } });
    expect(onPairingCodeChanged).toHaveBeenCalledExactlyOnceWith(pairing.currentCode);
    expect(pairing.currentCode).not.toBe(code);
    expect((await exchange(app, code)).status).toBe(401);
    expect((await exchange(app, key)).status).toBe(400);
    expect((await exchange(app, '   ')).status).toBe(400);
    expect((await exchange(app, pairing.currentCode)).status).toBe(200);
  });

  it('pauses pairing after five incorrect attempts and accepts the displayed code after cooldown', async () => {
    const { app, pairing } = createBridgeApp({
      dataDir: await makeTempDir(),
      logger: createLogger({ level: 'error' }),
    });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const code = pairing.currentCode;
    const wrong = code === '00000000' ? '11111111' : '00000000';
    for (let attempt = 1; attempt < 5; attempt++) {
      expect((await exchange(app, wrong)).status).toBe(401);
    }
    expect((await exchange(app, wrong)).status).toBe(429);
    clock.mockReturnValue(now + 29_999);
    expect((await exchange(app, code)).status).toBe(429);
    clock.mockReturnValue(now + 30_000);
    expect((await exchange(app, code)).status).toBe(200);
  });
});
