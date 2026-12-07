import {
  apiResponseSchema,
  catalogDataSchema,
  parseModelsDevCatalog,
  type CatalogData,
  type CatalogModel,
  type CatalogProvider,
} from '@sparktrans/shared';
import { z } from 'zod';
import catalog from './provider-catalog.json';
import { STORAGE, TIMINGS } from '@/src/shared/constants';
import { normalizeBaseUrl } from '@/src/shared/urls';

export type { CatalogModel };
export type Provider = CatalogProvider;
export { parseModelsDevCatalog };

export type CatalogState = CatalogData;

export const providers: Provider[] = catalog.providers;
export const catalogGeneratedAt = catalog.generatedAt;
export const MODELS_DEV_API_URL = 'https://models.dev/api.json';

const cachedCatalogSchema = catalogDataSchema.omit({ source: true, refreshFailed: true });

export function bundledCatalogState(): CatalogState {
  return {
    providers,
    generatedAt: catalogGeneratedAt,
    updatedAt: 0,
    source: 'bundled',
  };
}

function getLocalStorage() {
  type CatalogStorage = {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  type ExtensionApi = { storage?: { local?: CatalogStorage } };
  const api = globalThis as { browser?: ExtensionApi; chrome?: ExtensionApi };
  return api.browser?.storage?.local ?? api.chrome?.storage?.local;
}

export async function loadCatalog(): Promise<CatalogState> {
  const storage = getLocalStorage();
  if (!storage) return bundledCatalogState();
  try {
    const stored = await storage.get(STORAGE.providerCatalogKey);
    const parsed = cachedCatalogSchema.safeParse(stored[STORAGE.providerCatalogKey]);
    if (parsed.success && parsed.data.updatedAt > 0) {
      return { ...parsed.data, source: 'remote' };
    }
  } catch {
    /* 回退本地内置快照 */
  }
  return bundledCatalogState();
}

type SyncResult = { updated: boolean; catalog: CatalogState; error?: string };
const pendingSync = new Map<string, Promise<SyncResult>>();

async function saveCatalog(candidate: CatalogState): Promise<SyncResult> {
  const storage = getLocalStorage();
  if (!storage) return { updated: true, catalog: candidate };
  const save = async () => {
    const latest = await loadCatalog();
    if (latest.updatedAt > candidate.updatedAt) return { updated: false, catalog: latest };
    const { providers, generatedAt, updatedAt } = candidate;
    await storage.set({ [STORAGE.providerCatalogKey]: { providers, generatedAt, updatedAt } });
    return { updated: true, catalog: candidate };
  };
  // Settings and the background worker can finish a refresh in either order.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(STORAGE.providerCatalogKey, save) : save();
}

async function fetchCatalogFromBridge(bridgeUrl: string, force: boolean): Promise<CatalogState | null> {
  try {
    const url = `${normalizeBaseUrl(bridgeUrl)}/api/catalog${force ? '?force=true' : ''}`;
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const envelope = apiResponseSchema(catalogDataSchema).safeParse(await response.json());
    if (!envelope.success) return null;
    return envelope.data.data;
  } catch {
    return null;
  }
}

export async function syncCatalog(
  force = false,
  endpoint: string = MODELS_DEV_API_URL,
  bridgeUrl?: string,
): Promise<SyncResult> {
  const current = await loadCatalog();
  if (!force && current.source === 'remote' && Date.now() - current.updatedAt < TIMINGS.catalogRefreshIntervalMs) {
    return { updated: false, catalog: current };
  }
  const key = JSON.stringify([endpoint, bridgeUrl, force]);
  const pending = pendingSync.get(key);
  if (pending) return pending;

  const task = (async () => {
    let fallback = current;
    try {
      let nextState: CatalogState | null = null;
      if (bridgeUrl && endpoint === MODELS_DEV_API_URL) {
        const bridge = await fetchCatalogFromBridge(bridgeUrl, force);
        if (bridge?.source === 'remote' && bridge.updatedAt >= current.updatedAt) {
          fallback = bridge;
          if (!bridge.refreshFailed) nextState = bridge;
        }
      }

      if (!nextState) {
        const response = await fetch(endpoint, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMINGS.catalogSyncTimeoutMs),
        });
        if (!response.ok) throw new Error(`拉取模型目录失败（HTTP ${response.status}）`);
        const nextProviders = parseModelsDevCatalog(await response.json());
        const now = Date.now();
        nextState = {
          providers: nextProviders,
          generatedAt: new Date(now).toISOString(),
          updatedAt: now,
          source: 'remote',
        };
      }

      return await saveCatalog(nextState);
    } catch (error) {
      return {
        updated: false,
        catalog: fallback,
        error:
          (error instanceof Error ? error.message : '同步失败') +
          (fallback.source === 'bundled' ? '，已使用内置目录。' : '，已使用最近的缓存目录。'),
      };
    } finally {
      pendingSync.delete(key);
    }
  })();

  pendingSync.set(key, task);
  return task;
}

export function findModel(providerId: string, modelId: string, list: Provider[] = providers) {
  return list.find((provider) => provider.id === providerId)?.models.find((model) => model.id === modelId);
}

const modelResponse = z.object({ data: z.array(z.object({ id: z.string().min(1) }).passthrough()) });

export async function fetchModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const url = new URL(normalizeBaseUrl(baseUrl));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('请输入有效的 API 地址。');
  url.pathname = `${url.pathname.replace(/\/$/, '')}/models`;
  url.search = '';
  url.hash = '';
  const response = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(TIMINGS.fetchModelsTimeoutMs),
  });
  if (!response.ok) throw new Error(`获取模型失败（HTTP ${response.status}），可手动输入模型 ID。`);
  const parsed = modelResponse.safeParse(await response.json());
  if (!parsed.success) throw new Error('模型列表格式不兼容，可手动输入模型 ID。');
  return [...new Set(parsed.data.data.map((model) => model.id))].sort();
}
