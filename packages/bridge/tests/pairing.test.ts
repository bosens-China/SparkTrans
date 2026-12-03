import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridgeApp } from '../src/app';
import { createLogger } from '../src/logger';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-pairing-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('interactive bridge pairing', () => {
  it('returns 409 when bridge runs in non-interactive mode', async () => {
    const dir = await makeTempDir();
    const { app } = createBridgeApp({
      port: 17455,
      dataDir: dir,
      logger: createLogger({ level: 'error' }),
    });

    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as { data: { interactivePairing?: boolean } };
    expect(health.data.interactivePairing).toBe(false);

    const res = await app.request('/api/pairing/request', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(res.status).toBe(409);
  });

  it('approves interactive pairing once, blocks origin theft, and rejects concurrent duplicates', async () => {
    const dir = await makeTempDir();
    let resolvePrompt!: (approved: boolean) => void;
    let promptCode = '';

    const { app, store } = createBridgeApp({
      port: 17455,
      dataDir: dir,
      logger: createLogger({ level: 'error' }),
      onPairingPrompt: ({ code, origin }) => {
        expect(origin).toBe('chrome-extension://ext-a');
        promptCode = code;
        return new Promise<boolean>((resolve) => {
          resolvePrompt = resolve;
        });
      },
    });

    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as { data: { interactivePairing?: boolean } };
    expect(health.data.interactivePairing).toBe(true);

    const startRes = await app.request('/api/pairing/request', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(startRes.status).toBe(200);
    const startJson = (await startRes.json()) as { data: { requestId: string; code: string } };
    expect(startJson.data.code).toMatch(/^\d{3}-\d{3}$/);
    expect(startJson.data.code).toBe(promptCode);

    // Concurrent second request while pending returns 409
    const dupRes = await app.request('/api/pairing/request', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://ext-b' },
    });
    expect(dupRes.status).toBe(409);

    // Different origin cannot poll another extension's pairing request
    const hijackRes = await app.request(`/api/pairing/status/${startJson.data.requestId}`, {
      headers: { Origin: 'chrome-extension://ext-b' },
    });
    expect(hijackRes.status).toBe(404);

    // Pending poll before user hits Enter
    const pendingRes = await app.request(`/api/pairing/status/${startJson.data.requestId}`, {
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(await pendingRes.json()).toMatchObject({ data: { status: 'pending' } });

    // User approves in terminal
    resolvePrompt(true);
    await new Promise((r) => setTimeout(r, 10));

    const approvedRes = await app.request(`/api/pairing/status/${startJson.data.requestId}`, {
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(approvedRes.status).toBe(200);
    const approvedJson = (await approvedRes.json()) as { data: { status: string; pairingKey?: string } };
    expect(approvedJson.data.status).toBe('approved');
    expect(approvedJson.data.pairingKey).toBe(await store.getPairingKey());

    // One-time delivery: second poll after approval returns 404
    const secondPoll = await app.request(`/api/pairing/status/${startJson.data.requestId}`, {
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(secondPoll.status).toBe(404);
  });

  it('handles terminal rejection and TTL expiry cleanly', async () => {
    const dir = await makeTempDir();
    let aborted = false;
    let promptCount = 0;

    const { app } = createBridgeApp({
      port: 17455,
      dataDir: dir,
      pairingTtlMs: 40,
      logger: createLogger({ level: 'error' }),
      onPairingPrompt: ({ signal }) => {
        promptCount += 1;
        if (promptCount === 1) {
          return Promise.resolve(false);
        }
        return new Promise<boolean>((resolve) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            resolve(false);
          });
        });
      },
    });

    const rejStart = await app.request('/api/pairing/request', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    const rejId = ((await rejStart.json()) as { data: { requestId: string } }).data.requestId;
    await new Promise((r) => setTimeout(r, 10));
    const rejPoll = await app.request(`/api/pairing/status/${rejId}`, {
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(await rejPoll.json()).toMatchObject({ data: { status: 'rejected' } });

    const expStart = await app.request('/api/pairing/request', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    const expId = ((await expStart.json()) as { data: { requestId: string } }).data.requestId;
    await new Promise((r) => setTimeout(r, 70));
    expect(aborted).toBe(true);
    const expPoll = await app.request(`/api/pairing/status/${expId}`, {
      headers: { Origin: 'chrome-extension://ext-a' },
    });
    expect(await expPoll.json()).toMatchObject({ data: { status: 'expired' } });
  });
});
