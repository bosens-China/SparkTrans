import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { ChatGPTAccountSummary } from '@sparktrans/shared';

const storedAccountSchema = z.object({
  clientId: z.string().min(1),
  email: z.string(),
  issuer: z.string().min(1),
  subject: z.string().min(1),
  label: z.string().min(1),
  extAgentHostId: z.string().min(1),
  idToken: z.string().nullable(),
  accessToken: z.string().nullable(),
  refreshToken: z.string().nullable(),
  tokenType: z.string().default('Bearer'),
  expiresIn: z.number().nonnegative().nullable(),
  expiresAt: z.number().nonnegative().nullable(),
  earliestRefreshAt: z.number().nonnegative().nullable().optional(),
  scopes: z.array(z.string()),
  planUsageEnabled: z.boolean(),
  signedIn: z.boolean(),
  savedAt: z.string(),
});

export type StoredChatGPTAccount = z.infer<typeof storedAccountSchema>;

const stateFileSchema = z.object({
  version: z.literal(1),
  pairingKey: z.string().min(32).optional(),
  pairedAt: z.string().optional(),
  extAgentHostId: z.string().min(1),
  activeClientId: z.string().nullable(),
  accounts: z.array(storedAccountSchema),
});

type PersistedState = z.infer<typeof stateFileSchema>;

function parseState(raw: string): PersistedState {
  try {
    return stateFileSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error('凭证文件格式不兼容，请检查 state.json。');
  }
}

export function defaultDataDir(): string {
  const configured = process.env.SPARKTRANS_BRIDGE_DATA_DIR?.trim();
  if (configured) return configured;
  return join(homedir(), '.config', 'sparktrans-bridge');
}

export function generateJwkThumbprintHostId(): string {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  if (!jwk.crv || !jwk.kty || !jwk.x || !jwk.y) {
    throw new Error('Failed to export EC public JWK for host ID generation');
  }
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  const thumbprint = createHash('sha256').update(canonical).digest('base64url');
  return `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${thumbprint}`;
}

export function toAccountSummary(account: StoredChatGPTAccount, activeClientId: string | null): ChatGPTAccountSummary {
  return {
    clientId: account.clientId,
    email: account.email,
    subject: account.subject,
    label: account.label,
    planUsageEnabled: account.planUsageEnabled,
    signedIn: account.signedIn,
    active: account.clientId === activeClientId,
    expiresAt: account.expiresAt,
    savedAt: account.savedAt,
  };
}

export class CredentialStore {
  readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string = defaultDataDir()) {
    this.filePath = join(dataDir, 'state.json');
  }

  private async loadOrCreate(): Promise<PersistedState> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      return parseState(raw);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw error;
    }
    const initial: PersistedState = {
      version: 1,
      extAgentHostId: generateJwkThumbprintHostId(),
      activeClientId: null,
      accounts: [],
    };
    await this.writeAtomic(initial);
    return initial;
  }

  private async writeAtomic(state: PersistedState): Promise<void> {
    const dir = dirname(this.filePath);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tempPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await chmod(tempPath, 0o600);
    await rename(tempPath, this.filePath);
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async getPairingKey(): Promise<string> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      if (state.pairingKey) return state.pairingKey;
      const pairingKey = randomBytes(32).toString('base64url');
      await this.writeAtomic({ ...state, pairingKey });
      return pairingKey;
    });
  }

  async confirmPairing(): Promise<string> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const pairingKey = state.pairingKey ?? randomBytes(32).toString('base64url');
      const pairedAt = state.pairedAt ?? new Date().toISOString();
      if (state.pairingKey !== pairingKey || state.pairedAt !== pairedAt) {
        await this.writeAtomic({ ...state, pairingKey, pairedAt });
      }
      return pairingKey;
    });
  }

  async getStartupSummary(): Promise<{ pairingKey: string; hasExistingPairing: boolean; accountCount: number }> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const pairingKey = state.pairingKey ?? randomBytes(32).toString('base64url');
      if (!state.pairingKey) {
        await this.writeAtomic({ ...state, pairingKey });
      }
      return {
        pairingKey,
        hasExistingPairing: Boolean(state.pairedAt || state.accounts.length > 0),
        accountCount: state.accounts.length,
      };
    });
  }

  async getHostId(): Promise<string> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      return state.extAgentHostId;
    });
  }

  async getSnapshot(): Promise<{
    hostId: string;
    activeClientId: string | null;
    accounts: StoredChatGPTAccount[];
  }> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      return {
        hostId: state.extAgentHostId,
        activeClientId: state.activeClientId,
        accounts: state.accounts,
      };
    });
  }

  async getAccount(clientId: string): Promise<StoredChatGPTAccount | null> {
    const state = await this.getSnapshot();
    return state.accounts.find((account) => account.clientId === clientId) ?? null;
  }

  async getActiveAccount(): Promise<StoredChatGPTAccount | null> {
    const state = await this.getSnapshot();
    if (!state.activeClientId) return null;
    return state.accounts.find((account) => account.clientId === state.activeClientId) ?? null;
  }

  async upsertAccount(record: StoredChatGPTAccount, makeActive = true): Promise<StoredChatGPTAccount> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const filtered = state.accounts.filter((item) => item.clientId !== record.clientId);
      const nextAccounts = [...filtered, record];
      const nextState: PersistedState = {
        ...state,
        activeClientId: makeActive ? record.clientId : state.activeClientId,
        accounts: nextAccounts,
      };
      await this.writeAtomic(nextState);
      return record;
    });
  }

  async saveRefreshedAccount(previous: StoredChatGPTAccount, updated: StoredChatGPTAccount): Promise<boolean> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const index = state.accounts.findIndex((account) => account.clientId === previous.clientId);
      const account = state.accounts[index];
      if (!account?.signedIn || account.refreshToken !== previous.refreshToken || account.savedAt !== previous.savedAt)
        return false;
      state.accounts[index] = updated;
      await this.writeAtomic(state);
      return true;
    });
  }

  async setActiveAccount(clientId: string): Promise<StoredChatGPTAccount | null> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const target = state.accounts.find((item) => item.clientId === clientId) ?? null;
      if (!target) return null;
      await this.writeAtomic({
        ...state,
        activeClientId: clientId,
      });
      return target;
    });
  }

  async clearAccountTokens(clientId: string, expected?: StoredChatGPTAccount): Promise<StoredChatGPTAccount | null> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const index = state.accounts.findIndex((item) => item.clientId === clientId);
      const existing = index === -1 ? undefined : state.accounts[index];
      if (
        !existing ||
        (expected && (existing.refreshToken !== expected.refreshToken || existing.savedAt !== expected.savedAt))
      )
        return null;
      const cleared: StoredChatGPTAccount = {
        ...existing,
        idToken: null,
        accessToken: null,
        refreshToken: null,
        expiresIn: null,
        expiresAt: null,
        earliestRefreshAt: null,
        scopes: [],
        planUsageEnabled: false,
        signedIn: false,
        savedAt: new Date().toISOString(),
      };
      const nextAccounts = [...state.accounts];
      nextAccounts[index] = cleared;
      await this.writeAtomic({
        ...state,
        accounts: nextAccounts,
      });
      return cleared;
    });
  }

  async deleteAccount(clientId: string): Promise<boolean> {
    return this.runSerialized(async () => {
      const state = await this.loadOrCreate();
      const nextAccounts = state.accounts.filter((item) => item.clientId !== clientId);
      if (nextAccounts.length === state.accounts.length) return false;
      const nextActive = state.activeClientId === clientId ? (nextAccounts[0]?.clientId ?? null) : state.activeClientId;
      await this.writeAtomic({
        ...state,
        activeClientId: nextActive,
        accounts: nextAccounts,
      });
      return true;
    });
  }
}
