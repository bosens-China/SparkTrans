import { generatedAt, providers as rawProviders } from '@opencode-ai/models/snapshot';
import { parseModelsDevCatalog, type CatalogData, type CatalogProvider } from '@sparktrans/shared';

const MODELS_DEV_API_URL = 'https://models.dev/api.json';
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12_000;

export class CatalogService {
  private readonly bundled: CatalogData;
  private cached: CatalogData | null = null;
  private pending: Promise<CatalogData> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly apiUrl: string;

  constructor(options: { fetchImpl?: typeof fetch; apiUrl?: string } = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.apiUrl = options.apiUrl ?? MODELS_DEV_API_URL;
    this.bundled = {
      providers: parseModelsDevCatalog(rawProviders),
      generatedAt,
      updatedAt: 0,
      source: 'bundled',
    };
  }

  getBundledCatalog(): CatalogData {
    return this.bundled;
  }

  getCachedOrBundledCatalog(): CatalogData {
    return this.cached ?? this.bundled;
  }

  findOpenAIModelContextLength(slug: string): number | undefined {
    const catalog = this.getCachedOrBundledCatalog();
    const openai = catalog.providers.find((provider: CatalogProvider) => provider.id === 'openai');
    if (!openai) return undefined;
    const exact = openai.models.find((model) => model.id === slug);
    if (exact) return exact.contextLength;
    const lower = slug.toLowerCase();
    return openai.models.find((model) => model.id.toLowerCase() === lower)?.contextLength;
  }

  async getCatalog(force = false): Promise<CatalogData> {
    if (!force && this.cached && Date.now() - this.cached.updatedAt < REFRESH_INTERVAL_MS) {
      return this.cached;
    }
    if (this.pending) return this.pending;

    const task = (async () => {
      try {
        const response = await this.fetchImpl(this.apiUrl, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const parsedProviders = parseModelsDevCatalog(await response.json());
        const now = Date.now();
        const next: CatalogData = {
          providers: parsedProviders,
          generatedAt: new Date(now).toISOString(),
          updatedAt: now,
          source: 'remote',
        };
        this.cached = next;
        return next;
      } catch {
        return { ...(this.cached ?? this.bundled), refreshFailed: true };
      } finally {
        this.pending = null;
      }
    })();

    this.pending = task;
    return task;
  }
}
