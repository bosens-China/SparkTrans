import { randomInt, timingSafeEqual } from 'node:crypto';
import type { BridgePairingExchangeData } from '@sparktrans/shared';
import { SiwcError } from '../auth/siwc';
import type { CredentialStore } from '../store/credentials';

const DEFAULT_MAX_ATTEMPTS = 5;
const COOLDOWN_MS = 30_000;
const encoder = new TextEncoder();

export type PairingCodeChangeHandler = (code: string) => void;

function generatePairingCode(): string {
  return randomInt(0, 100_000_000).toString().padStart(8, '0');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Manages the startup 8-digit pairing code shown in the terminal,
 * exchanging it once for the persistent pairingKey stored on disk.
 */
export class PairingCodeManager {
  private readonly store: CredentialStore;
  private readonly maxAttempts: number;
  private readonly onCodeChanged?: PairingCodeChangeHandler;
  private code = generatePairingCode();
  private failedAttempts = 0;
  private blockedUntil = 0;

  constructor(options: { store: CredentialStore; maxAttempts?: number; onCodeChanged?: PairingCodeChangeHandler }) {
    this.store = options.store;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.onCodeChanged = options.onCodeChanged;
  }

  get currentCode(): string {
    return this.code;
  }

  async exchange(code: string): Promise<BridgePairingExchangeData> {
    const now = Date.now();
    if (now < this.blockedUntil) {
      const seconds = Math.ceil((this.blockedUntil - now) / 1000);
      throw new SiwcError('PAIRING_RATE_LIMITED', 429, `请在 ${seconds} 秒后重新输入终端配对码。`);
    }

    if (!safeEqual(code, this.code)) {
      if (++this.failedAttempts >= this.maxAttempts) {
        this.failedAttempts = 0;
        this.blockedUntil = now + COOLDOWN_MS;
        throw new SiwcError('PAIRING_RATE_LIMITED', 429, '配对码连续输错，请在 30 秒后重试。');
      }
      throw new SiwcError('INVALID_PAIRING_CODE', 401, '配对码不正确，请核对终端显示的 8 位数字。');
    }

    const pairingKey = await this.store.confirmPairing();
    // Another exchange may have consumed this code while the key was being read.
    if (this.code !== code) {
      throw new SiwcError('INVALID_PAIRING_CODE', 401, '配对码已使用，请复制终端显示的新配对码。');
    }
    do {
      this.code = generatePairingCode();
    } while (this.code === code);
    this.failedAttempts = 0;
    this.onCodeChanged?.(this.code);
    return { pairingKey };
  }
}
