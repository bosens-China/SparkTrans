const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g;
const WINDOW_MS = 4000;
const MIN_ELAPSED_MS = 250;
const COALESCE_MS = 100;

/** Lightweight mixed CJK/Latin token count estimate for live streaming throughput. */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  const cjkCount = text.match(CJK_RE)?.length ?? 0;
  const otherCount = text.length - cjkCount;
  return cjkCount * 0.85 + otherCount * 0.25;
}

/** Tracks rolling average output tokens per second across concurrent translation streams. */
export class TokenRateTracker {
  private startedAt = 0;
  private samples: Array<{ at: number; tokens: number }> = [];

  record(deltaText: string, now = Date.now()): void {
    const tokens = estimateTokenCount(deltaText);
    if (tokens <= 0) return;
    if (!this.startedAt) this.startedAt = now;
    const last = this.samples.at(-1);
    if (last && now - last.at <= COALESCE_MS) {
      last.tokens += tokens;
    } else {
      this.samples.push({ at: now, tokens });
    }
    this.prune(now);
  }

  rate(now = Date.now()): number | undefined {
    this.prune(now);
    if (!this.startedAt || !this.samples.length) return undefined;
    const windowStart = Math.max(this.startedAt, now - WINDOW_MS);
    const elapsedMs = now - windowStart;
    if (elapsedMs < MIN_ELAPSED_MS) return undefined;
    const total = this.samples.reduce((sum, sample) => sum + sample.tokens, 0);
    const value = Math.round(total / (elapsedMs / 1000));
    return value > 0 ? value : undefined;
  }

  private prune(now: number): void {
    const cutoff = now - WINDOW_MS;
    while (this.samples.length && this.samples[0]!.at < cutoff) {
      this.samples.shift();
    }
  }
}
