import { z } from 'zod';
import { SIWC_ERROR_CODES, type ChatGPTModelItem, type ChatGPTModelsData } from '@sparktrans/shared';
import type { CatalogService } from '../catalog/service';
import type { StoredChatGPTAccount } from '../store/credentials';
import { SIWC_RESOURCE, SiwcError, TOKEN_REQUEST_TIMEOUT_MS } from './siwc-shared';

const siwcModelsResponseSchema = z.object({
  models: z
    .array(
      z.object({
        slug: z.string().min(1),
        display_name: z.string().min(1).optional(),
        visibility: z.string().optional(),
      }),
    )
    .optional(),
  data: z
    .array(
      z.object({
        id: z.string().min(1),
      }),
    )
    .optional(),
});

export async function listAccountModels(
  clientId: string | undefined,
  auth: {
    ensureValidAccessToken: (
      clientId?: string,
      forceRefresh?: boolean,
    ) => Promise<{ accessToken: string; account: StoredChatGPTAccount }>;
  },
  fetchImpl: typeof fetch,
  catalog: CatalogService,
): Promise<ChatGPTModelsData> {
  let { accessToken, account } = await auth.ensureValidAccessToken(clientId, false);
  let response = await fetchImpl(`${SIWC_RESOURCE}/models`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
  });

  if (response.status === 401) {
    ({ accessToken, account } = await auth.ensureValidAccessToken(account.clientId, true));
    response = await fetchImpl(`${SIWC_RESOURCE}/models`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new SiwcError(
      response.status === 401 ? SIWC_ERROR_CODES.invalidUser : 'list_models_failed',
      response.status,
      `获取 ChatGPT 可用模型失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 120)}` : ''}`,
    );
  }

  const parsed = siwcModelsResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new SiwcError('invalid_models_response', 502, 'ChatGPT 模型目录返回格式无效。');
  }

  const items: ChatGPTModelItem[] = [];
  if (parsed.data.models) {
    for (const model of parsed.data.models) {
      if (model.visibility && model.visibility !== 'list') continue;
      items.push({
        slug: model.slug,
        displayName: model.display_name ?? model.slug,
        contextLength: catalog.findOpenAIModelContextLength(model.slug),
      });
    }
  } else if (parsed.data.data) {
    for (const model of parsed.data.data) {
      items.push({
        slug: model.id,
        displayName: model.id,
        contextLength: catalog.findOpenAIModelContextLength(model.id),
      });
    }
  }

  return {
    models: items,
    accountClientId: account.clientId,
    accountEmail: account.email,
  };
}
