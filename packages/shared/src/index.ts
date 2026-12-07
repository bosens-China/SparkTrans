import { z } from 'zod';

export { readSseData } from './sse';

export const BRIDGE_DEFAULTS = {
  host: '127.0.0.1',
  port: 17455,
  callbackPath: '/auth/callback',
  url: 'http://127.0.0.1:17455',
  openaiBaseUrl: 'http://127.0.0.1:17455/v1',
  agentNameHint: 'SparkTrans',
  chatgptUsageUrl: 'https://chatgpt.com/settings/usage',
  providerId: 'chatgpt-bridge',
} as const;

export const SIWC_ERROR_CODES = {
  usageLimitExceeded: 'subscription_sharing_usage_limit_exceeded',
  userNotEligible: 'subscription_sharing_user_not_eligible',
  usageUnavailable: 'subscription_sharing_usage_unavailable',
  unsupportedCapability: 'subscription_sharing_unsupported_capability',
  routeNotSupported: 'subscription_sharing_route_not_supported',
  invalidUser: 'subscription_sharing_invalid_user',
  scopeNotAuthorized: 'chatpass_v2_scope_not_authorized',
  invalidAuthorizationContext: 'chatpass_v2_invalid_authorization_context',
  userUnavailable: 'subscription_sharing_user_unavailable',
  authRequired: 'auth_required',
} as const;

export function apiResponseSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    code: z.string(),
    message: z.string(),
    data: dataSchema,
  });
}

export const bridgeHealthDataSchema = z.object({
  status: z.literal('ok'),
  pairingRequired: z.boolean().optional(),
  version: z.string(),
  host: z.string(),
  port: z.number().int().positive(),
  bridgeUrl: z.string().url(),
  openaiBaseUrl: z.string().url(),
  hostId: z.string().min(1),
});

export type BridgeHealthData = z.infer<typeof bridgeHealthDataSchema>;

export const bridgePairingExchangeInputSchema = z.object({
  code: z
    .string()
    .transform((value) => value.replace(/[\s-]+/g, ''))
    .pipe(z.string().regex(/^\d{8}$/)),
});

export type BridgePairingExchangeInput = z.infer<typeof bridgePairingExchangeInputSchema>;

export const bridgePairingExchangeDataSchema = z.object({
  pairingKey: z.string().min(1),
});

export type BridgePairingExchangeData = z.infer<typeof bridgePairingExchangeDataSchema>;

export const chatgptAccountSummarySchema = z.object({
  clientId: z.string().min(1),
  email: z.string(),
  subject: z.string().min(1),
  label: z.string().min(1),
  planUsageEnabled: z.boolean(),
  signedIn: z.boolean(),
  active: z.boolean(),
  expiresAt: z.number().nonnegative().nullable(),
  savedAt: z.string(),
});

export type ChatGPTAccountSummary = z.infer<typeof chatgptAccountSummarySchema>;

export const chatgptStatusDataSchema = z.object({
  hostId: z.string().min(1),
  activeClientId: z.string().nullable(),
  accounts: z.array(chatgptAccountSummarySchema),
  hasPendingAuth: z.boolean(),
});

export const chatgptDeleteDataSchema = chatgptStatusDataSchema.extend({ revokedRemotely: z.boolean() });
export type ChatGPTDeleteData = z.infer<typeof chatgptDeleteDataSchema>;

export type ChatGPTStatusData = z.infer<typeof chatgptStatusDataSchema>;

export const chatgptStartAuthInputSchema = z.object({
  clientId: z.string().min(1).optional(),
  forceConsent: z.boolean().optional(),
  label: z.string().trim().min(1).max(80).optional(),
});

export type ChatGPTStartAuthInput = z.infer<typeof chatgptStartAuthInputSchema>;

export const chatgptStartAuthDataSchema = z.object({
  authorizeUrl: z.string().url(),
  state: z.string().min(1),
  expiresAt: z.number().int().positive(),
});

export type ChatGPTStartAuthData = z.infer<typeof chatgptStartAuthDataSchema>;

export const chatgptSignOutDataSchema = z.object({
  clientId: z.string().min(1),
  revokedRemotely: z.boolean(),
});

export type ChatGPTSignOutData = z.infer<typeof chatgptSignOutDataSchema>;

export const chatgptModelItemSchema = z.object({
  slug: z.string().min(1),
  displayName: z.string().min(1),
  contextLength: z.number().int().positive().optional(),
});

export type ChatGPTModelItem = z.infer<typeof chatgptModelItemSchema>;

export const chatgptModelsDataSchema = z.object({
  models: z.array(chatgptModelItemSchema),
  accountClientId: z.string().min(1),
  accountEmail: z.string(),
});

export type ChatGPTModelsData = z.infer<typeof chatgptModelsDataSchema>;

export const catalogModelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  contextLength: z.number().int().positive(),
});

export type CatalogModel = z.infer<typeof catalogModelSchema>;

export const catalogProviderSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  baseUrl: z.string().min(1),
  models: z.array(catalogModelSchema),
});

export type CatalogProvider = z.infer<typeof catalogProviderSchema>;

export const catalogDataSchema = z.object({
  providers: z.array(catalogProviderSchema).min(1),
  generatedAt: z.string(),
  updatedAt: z.number().nonnegative(),
  source: z.enum(['remote', 'bundled']),
  refreshFailed: z.boolean().optional(),
});

export type CatalogData = z.infer<typeof catalogDataSchema>;

export const SELECTED_CATALOG_PROVIDERS: ReadonlyArray<{ id: string; name: string; url?: string }> = [
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'siliconflow-cn', name: '硅基流动（中国）' },
  { id: 'volcengine', name: '火山方舟' },
  { id: 'lmstudio', name: 'LM Studio' },
];

const remoteModelSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    status: z.string().optional(),
    limit: z.object({ context: z.number().nonnegative() }).optional(),
    modalities: z
      .object({
        input: z.array(z.string()).optional(),
        output: z.array(z.string()).optional(),
      })
      .optional(),
  })
  .passthrough();

const remoteProviderSchema = z
  .object({
    api: z.string().optional(),
    models: z.record(z.string(), remoteModelSchema).optional(),
  })
  .passthrough();

export function parseModelsDevCatalog(raw: unknown): CatalogProvider[] {
  if (typeof raw !== 'object' || raw === null) throw new Error('模型目录格式无效。');
  const record = raw as Record<string, unknown>;
  const parsedProviders: CatalogProvider[] = [];

  for (const { id, name, url } of SELECTED_CATALOG_PROVIDERS) {
    const entry = remoteProviderSchema.safeParse(record[id]);
    if (!entry.success) continue;
    const baseUrl = url ?? entry.data.api;
    if (!baseUrl) continue;
    const models = Object.values(entry.data.models ?? {})
      .filter(
        (model) =>
          model.status !== 'deprecated' &&
          model.status !== 'alpha' &&
          (model.limit?.context ?? 0) > 0 &&
          model.modalities?.input?.includes('text') &&
          model.modalities?.output?.includes('text'),
      )
      .map((model) => ({
        id: model.id,
        name: model.name,
        contextLength: Math.round(model.limit!.context),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    parsedProviders.push({ id, name, baseUrl, models });
  }

  if (!parsedProviders.length) throw new Error('未在远端目录中解析到任何可用供应商。');
  parsedProviders.push({ id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: [] });
  return parsedProviders;
}
