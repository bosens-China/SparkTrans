import { randomBytes, randomInt } from 'node:crypto';
import type { BridgePairingRequestData, BridgePairingStatusData } from '@sparktrans/shared';
import { SiwcError } from '../auth/siwc';
import type { CredentialStore } from '../store/credentials';

const DEFAULT_PAIRING_TTL_MS = 2 * 60 * 1000;
const SETTLED_RETENTION_MS = 60 * 1000;

export type PairingPromptHandler = (info: { code: string; origin: string; signal: AbortSignal }) => Promise<boolean>;

interface PairingEntry {
  requestId: string;
  code: string;
  origin: string;
  status: BridgePairingStatusData['status'];
  expiresAt: number;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

export class PairingCoordinator {
  private readonly store: CredentialStore;
  private readonly onPrompt?: PairingPromptHandler;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, PairingEntry>();

  constructor(options: { store: CredentialStore; onPrompt?: PairingPromptHandler; ttlMs?: number }) {
    this.store = options.store;
    this.onPrompt = options.onPrompt;
    this.ttlMs = options.ttlMs ?? DEFAULT_PAIRING_TTL_MS;
  }

  get isInteractive(): boolean {
    return Boolean(this.onPrompt);
  }

  private expireIfNeeded(entry: PairingEntry): void {
    if (entry.status === 'pending' && Date.now() >= entry.expiresAt) {
      this.settle(entry, 'expired');
    }
  }

  private settle(entry: PairingEntry, nextStatus: 'approved' | 'rejected' | 'expired'): void {
    if (entry.status !== 'pending') return;
    entry.status = nextStatus;
    clearTimeout(entry.timer);
    if (!entry.controller.signal.aborted) {
      entry.controller.abort();
    }
    entry.cleanupTimer = setTimeout(() => {
      this.entries.delete(entry.requestId);
    }, SETTLED_RETENTION_MS);
    entry.cleanupTimer.unref?.();
  }

  requestPairing(origin: string): BridgePairingRequestData {
    if (!this.onPrompt) {
      throw new SiwcError(
        'INTERACTIVE_UNAVAILABLE',
        409,
        '当前助手运行在非交互模式下，请使用 npx sparktrans-bridge --pairing-key 手动配对。',
      );
    }

    for (const entry of this.entries.values()) {
      this.expireIfNeeded(entry);
      if (entry.status === 'pending') {
        throw new SiwcError('PAIRING_IN_PROGRESS', 409, '已有待确认的配对请求，请先在终端按回车确认或等待其过期。');
      }
    }

    const requestId = randomBytes(32).toString('base64url');
    const digits = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const code = `${digits.slice(0, 3)}-${digits.slice(3)}`;
    const expiresAt = Date.now() + this.ttlMs;
    const controller = new AbortController();

    const entry: PairingEntry = {
      requestId,
      code,
      origin,
      status: 'pending',
      expiresAt,
      controller,
      timer: setTimeout(() => {
        this.settle(entry, 'expired');
      }, this.ttlMs),
    };
    entry.timer.unref?.();
    this.entries.set(requestId, entry);

    void this.onPrompt({ code, origin, signal: controller.signal })
      .then((approved) => {
        this.settle(entry, approved ? 'approved' : 'rejected');
      })
      .catch(() => {
        this.settle(entry, 'expired');
      });

    return { requestId, code, expiresAt };
  }

  async pollPairing(requestId: string, origin: string): Promise<BridgePairingStatusData> {
    const entry = this.entries.get(requestId);
    if (!entry || entry.origin !== origin) {
      throw new SiwcError('PAIRING_NOT_FOUND', 404, '配对请求不存在或已失效，请重新发起。');
    }

    this.expireIfNeeded(entry);
    if (entry.status === 'pending') {
      return { status: 'pending' };
    }

    this.entries.delete(requestId);
    clearTimeout(entry.timer);
    if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);

    if (entry.status === 'approved') {
      const pairingKey = await this.store.getPairingKey();
      return { status: 'approved', pairingKey };
    }

    return { status: entry.status };
  }

  cancelActive(): void {
    for (const entry of this.entries.values()) {
      clearTimeout(entry.timer);
      if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
      if (!entry.controller.signal.aborted) {
        entry.controller.abort();
      }
    }
    this.entries.clear();
  }
}
