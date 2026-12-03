import { hc } from 'hono/client';
import type { BridgeRpcType } from 'sparktrans-bridge/rpc';
import {
  apiResponseSchema,
  bridgeHealthDataSchema,
  bridgePairingRequestDataSchema,
  bridgePairingStatusDataSchema,
  chatgptModelsDataSchema,
  chatgptSignOutDataSchema,
  chatgptStartAuthDataSchema,
  chatgptStatusDataSchema,
  type BridgeHealthData,
  type BridgePairingRequestData,
  type BridgePairingStatusData,
  type ChatGPTModelsData,
  type ChatGPTSignOutData,
  type ChatGPTStartAuthData,
  type ChatGPTStartAuthInput,
  type ChatGPTStatusData,
} from '@sparktrans/shared';
import { z } from 'zod';
import { isLocalBridgeUrl, normalizeBaseUrl } from '@/src/shared/urls';

const BRIDGE_REQUEST_TIMEOUT_MS = 10_000;

const timedBridgeFetch: typeof globalThis.fetch = async (input, init) => {
  try {
    return await globalThis.fetch(input as RequestInfo, {
      ...(init as RequestInit),
      redirect: 'error',
      signal: init?.signal ?? AbortSignal.timeout(BRIDGE_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error('未检测到本地助手，请先在终端运行 npx sparktrans-bridge。');
  }
};

function createBridgeClient(bridgeUrl: string, pairingKey?: string) {
  if (pairingKey && !isLocalBridgeUrl(bridgeUrl)) throw new Error('配对密钥只能发送到本机助手。');
  return hc<BridgeRpcType>(normalizeBaseUrl(bridgeUrl), {
    fetch: timedBridgeFetch,
    headers: pairingKey ? { Authorization: `Bearer ${pairingKey}` } : {},
  });
}

export class BridgePairingRequired extends Error {}

async function unwrapBridgeResponse<T extends z.ZodTypeAny>(response: Response, dataSchema: T): Promise<z.infer<T>> {
  const rawJson = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof rawJson === 'object' && rawJson !== null && 'message' in rawJson && typeof rawJson.message === 'string'
        ? rawJson.message
        : `本地助手请求失败（HTTP ${response.status}）。`;
    if (response.status === 401 && rawJson?.code === 'PAIRING_REQUIRED') throw new BridgePairingRequired(message);
    throw new Error(message);
  }

  const parsed = apiResponseSchema(dataSchema).safeParse(rawJson);
  if (!parsed.success) {
    throw new Error('本地助手返回数据格式不兼容，请升级 sparktrans-bridge。');
  }
  return (parsed.data as { data: z.infer<T> }).data;
}

export const getBridgeHealth = async (bridgeUrl: string): Promise<BridgeHealthData> => {
  const response = await createBridgeClient(bridgeUrl).api.health.$get();
  return unwrapBridgeResponse(response, bridgeHealthDataSchema);
};

export const requestBridgePairing = async (bridgeUrl: string): Promise<BridgePairingRequestData> => {
  const response = await createBridgeClient(bridgeUrl).api.pairing.request.$post();
  return unwrapBridgeResponse(response, bridgePairingRequestDataSchema);
};

export const pollBridgePairing = async (bridgeUrl: string, requestId: string): Promise<BridgePairingStatusData> => {
  const response = await createBridgeClient(bridgeUrl).api.pairing.status[':requestId'].$get({
    param: { requestId },
  });
  return unwrapBridgeResponse(response, bridgePairingStatusDataSchema);
};

export const getChatGPTStatus = async (bridgeUrl: string, pairingKey?: string): Promise<ChatGPTStatusData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.status.$get();
  return unwrapBridgeResponse(response, chatgptStatusDataSchema);
};

export const startChatGPTAuth = async (
  bridgeUrl: string,
  input: ChatGPTStartAuthInput = {},
  pairingKey?: string,
): Promise<ChatGPTStartAuthData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.start.$post({
    json: input,
  });
  return unwrapBridgeResponse(response, chatgptStartAuthDataSchema);
};

export const activateChatGPTAccount = async (
  bridgeUrl: string,
  clientId: string,
  pairingKey?: string,
): Promise<ChatGPTStatusData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.accounts[
    ':clientId'
  ].activate.$post({
    param: { clientId },
  });
  return unwrapBridgeResponse(response, chatgptStatusDataSchema);
};

export const signOutChatGPTAccount = async (
  bridgeUrl: string,
  clientId: string,
  pairingKey?: string,
): Promise<ChatGPTSignOutData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.accounts[':clientId'].signout.$post(
    {
      param: { clientId },
    },
  );
  return unwrapBridgeResponse(response, chatgptSignOutDataSchema);
};

export const deleteChatGPTAccount = async (
  bridgeUrl: string,
  clientId: string,
  pairingKey?: string,
): Promise<ChatGPTStatusData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.accounts[':clientId'].$delete({
    param: { clientId },
  });
  return unwrapBridgeResponse(response, chatgptStatusDataSchema);
};

export const listChatGPTModels = async (
  bridgeUrl: string,
  clientId?: string,
  pairingKey?: string,
): Promise<ChatGPTModelsData> => {
  const response = await createBridgeClient(bridgeUrl, pairingKey).api.auth.chatgpt.models.$get({
    query: clientId ? { clientId } : {},
  });
  return unwrapBridgeResponse(response, chatgptModelsDataSchema);
};
