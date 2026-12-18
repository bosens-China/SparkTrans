import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CredentialStore,
  generateJwkThumbprintHostId,
  toAccountSummary,
  type StoredChatGPTAccount,
} from '../src/store/credentials';

import { lockDataDirectory } from '../src/store/directory-lock';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-cred-test-'));
  tempDirs.push(dir);
  return dir;
}

function sampleAccount(overrides: Partial<StoredChatGPTAccount> = {}): StoredChatGPTAccount {
  return {
    clientId: 'oaiapp_123',
    email: 'user@example.com',
    issuer: 'https://auth.openai.com',
    subject: 'user-sub-1',
    label: 'Work ChatGPT',
    extAgentHostId: 'urn:ietf:params:oauth:jwk-thumbprint:sha-256:abc',
    idToken: 'id-token-secret',
    accessToken: 'access-token-secret',
    refreshToken: 'refresh-token-secret',
    tokenType: 'Bearer',
    expiresIn: 3600,
    expiresAt: Date.now() + 3600_000,
    earliestRefreshAt: null,
    scopes: ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct'],
    planUsageEnabled: true,
    signedIn: true,
    savedAt: new Date().toISOString(),
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('CredentialStore', () => {
  it('generates and persists a stable RFC 9278 JWK thumbprint host ID with 0600 permissions', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const first = await store.getHostId();
    const second = await store.getHostId();
    expect(first).toMatch(/^urn:ietf:params:oauth:jwk-thumbprint:sha-256:[A-Za-z0-9_-]+$/);
    expect(second).toBe(first);

    if (process.platform !== 'win32') {
      const info = await stat(store.filePath);
      expect(info.mode & 0o777).toBe(0o600);
    }

    const another = generateJwkThumbprintHostId();
    expect(another).not.toBe(first);
  });

  it.each([
    ['truncated JSON', '{'],
    ['unsupported version', '{"version":2,"accounts":[]}'],
  ])('preserves unreadable credential files (%s)', async (_label, contents) => {
    const store = new CredentialStore(await makeTempDir());
    await writeFile(store.filePath, contents);
    await expect(store.getHostId()).rejects.toThrow();
    expect(await readFile(store.filePath, 'utf8')).toBe(contents);
  });

  it('rejects stale refresh writes after sign-out and deletion', async () => {
    const store = new CredentialStore(await makeTempDir());
    const account = await store.upsertAccount(sampleAccount());
    const updated = { ...account, refreshToken: 'rotated' };
    await store.clearAccountTokens(account.clientId);
    expect(await store.saveRefreshedAccount(account, updated)).toBe(false);
    expect((await store.getAccount(account.clientId))?.signedIn).toBe(false);
    await store.deleteAccount(account.clientId);
    expect(await store.saveRefreshedAccount(account, updated)).toBe(false);
    expect(await store.getAccount(account.clientId)).toBeNull();
  });

  it('supports multi-account upsert, switch, token clearing while preserving clientId, and deletion', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const hostId = await store.getHostId();

    const a1 = sampleAccount({
      clientId: 'oaiapp_1',
      subject: 'sub_1',
      email: 'a@example.com',
      extAgentHostId: hostId,
    });
    const a2 = sampleAccount({
      clientId: 'oaiapp_2',
      subject: 'sub_2',
      email: 'b@example.com',
      extAgentHostId: hostId,
    });

    await store.upsertAccount(a1, true);
    await store.upsertAccount(a2, true);

    let snapshot = await store.getSnapshot();
    expect(snapshot.activeClientId).toBe('oaiapp_2');
    expect(snapshot.accounts).toHaveLength(2);

    await store.setActiveAccount('oaiapp_1');
    snapshot = await store.getSnapshot();
    expect(snapshot.activeClientId).toBe('oaiapp_1');

    const cleared = await store.clearAccountTokens('oaiapp_1');
    expect(cleared).not.toBeNull();
    expect(cleared?.clientId).toBe('oaiapp_1');
    expect(cleared?.signedIn).toBe(false);
    expect(cleared?.accessToken).toBeNull();
    expect(cleared?.refreshToken).toBeNull();
    expect(cleared?.idToken).toBeNull();
    expect(cleared?.planUsageEnabled).toBe(false);

    const summary = toAccountSummary(a2, 'oaiapp_2');
    expect(summary).not.toHaveProperty('accessToken');
    expect(summary).not.toHaveProperty('refreshToken');
    expect(summary).not.toHaveProperty('idToken');
    expect(summary.active).toBe(true);

    const deleted = await store.deleteAccount('oaiapp_1');
    expect(deleted).toBe(true);
    snapshot = await store.getSnapshot();
    expect(snapshot.accounts).toHaveLength(1);
    expect(snapshot.accounts[0]?.clientId).toBe('oaiapp_2');
  });

  it('tracks pairing completion for startup reuse banners while staying backward compatible', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);

    const before = await store.getStartupSummary();
    expect(before.hasExistingPairing).toBe(false);
    expect(before.accountCount).toBe(0);

    const key = await store.confirmPairing();
    expect(key).toBe(before.pairingKey);

    const after = await store.getStartupSummary();
    expect(after.hasExistingPairing).toBe(true);
    expect(after.pairingKey).toBe(key);

    // Legacy state.json with saved accounts but without pairedAt should still count as existing pairing.
    const legacyDir = await makeTempDir();
    const legacyStore = new CredentialStore(legacyDir);
    await legacyStore.upsertAccount(sampleAccount());
    const legacySummary = await legacyStore.getStartupSummary();
    expect(legacySummary.hasExistingPairing).toBe(true);
    expect(legacySummary.accountCount).toBe(1);
  });
});

it('locks one credential directory until its owner releases it', async () => {
  const dir = await makeTempDir();
  const release = await lockDataDirectory(dir);
  try {
    await expect(lockDataDirectory(dir)).rejects.toThrow('--data-dir');
    const releaseOther = await lockDataDirectory(await makeTempDir());
    await releaseOther();
  } finally {
    await release();
  }
  const releaseNext = await lockDataDirectory(dir);
  await releaseNext();
});
