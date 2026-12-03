import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SIWC_ERROR_CODES } from '@sparktrans/shared';

const chatMessageContentPartSchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
  })
  .passthrough();

const chatMessageSchema = z.object({
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  content: z.union([z.string(), z.array(chatMessageContentPartSchema), z.null()]),
});

export const chatCompletionsRequestSchema = z
  .object({
    model: z.string().min(1),
    messages: z.array(chatMessageSchema).min(1),
    stream: z.boolean().optional().default(false),
  })
  .passthrough();

export type ChatCompletionsRequest = z.infer<typeof chatCompletionsRequestSchema>;

export interface SiwcResponsesRequestBody {
  model: string;
  instructions?: string;
  input: Array<{ role: 'user' | 'assistant'; content: string }>;
  store: false;
  stream: true;
}

export interface ResponsesUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

function extractTextContent(content: string | Array<z.infer<typeof chatMessageContentPartSchema>> | null): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Translates an OpenAI Chat Completions request into an OpenAI SIWC Responses API body.
 * Enforces all preview restrictions: `store: false`, `stream: true`, system/developer messages
 * mapped to `instructions` (never `{ role: "system" }` in `input`), and unsupported fields stripped.
 */
export function chatRequestToResponsesBody(request: ChatCompletionsRequest): SiwcResponsesRequestBody {
  const instructionParts: string[] = [];
  const input: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const message of request.messages) {
    const text = extractTextContent(message.content);
    if (message.role === 'system' || message.role === 'developer') {
      if (text) instructionParts.push(text);
    } else if (message.role === 'user' || message.role === 'assistant') {
      input.push({ role: message.role, content: text });
    }
  }

  if (input.length === 0) {
    input.push({ role: 'user', content: '' });
  }

  const body: SiwcResponsesRequestBody = {
    model: request.model,
    input,
    store: false,
    stream: true,
  };
  if (instructionParts.length > 0) {
    body.instructions = instructionParts.join('\n\n');
  }
  return body;
}

export interface MappedUpstreamError {
  status: number;
  code: string;
  param?: string;
  requestId?: string;
  message: string;
  body: {
    error: {
      message: string;
      type: string;
      code: string;
      param?: string;
      request_id?: string;
    };
  };
}

const CODE_HINTS: Record<string, string> = {
  [SIWC_ERROR_CODES.usageLimitExceeded]:
    '已达到 ChatGPT 套餐或本应用的使用限额，请前往 https://chatgpt.com/settings/usage 查看或调整限额。',
  [SIWC_ERROR_CODES.userNotEligible]: '当前 ChatGPT 账号或工作区不支持套餐共享，请切换账号或改用 API Key。',
  [SIWC_ERROR_CODES.usageUnavailable]: '暂时无法验证 ChatGPT 套餐用量，请稍后重试。',
  [SIWC_ERROR_CODES.unsupportedCapability]: '请求包含 ChatGPT 套餐直连通道暂不支持的参数或能力。',
  [SIWC_ERROR_CODES.routeNotSupported]: '当前请求路径不被 ChatGPT 套餐直连通道支持。',
  [SIWC_ERROR_CODES.invalidUser]: 'ChatGPT 登录凭证已失效或被撤销，请前往扩展供应商页面重新登录。',
  [SIWC_ERROR_CODES.scopeNotAuthorized]: '当前授权缺少 ChatGPT 套餐使用权限，请重新授权。',
  [SIWC_ERROR_CODES.invalidAuthorizationContext]: '授权上下文无效，请重新登录 ChatGPT。',
  [SIWC_ERROR_CODES.userUnavailable]: 'ChatGPT 账号信息暂时不可用，请稍后重试。',
};

export function mapSiwcUpstreamError(
  status: number,
  rawBody: string,
  requestId?: string,
  fallbackCode = 'upstream_error',
): MappedUpstreamError {
  let parsed: Record<string, unknown> | undefined;
  try {
    const candidate = JSON.parse(rawBody);
    if (typeof candidate === 'object' && candidate !== null) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    // Upstream pre-stream errors can be plain text or non-JSON.
  }

  const nestedError =
    parsed && typeof parsed.error === 'object' && parsed.error !== null
      ? (parsed.error as Record<string, unknown>)
      : undefined;

  const code =
    (typeof nestedError?.code === 'string' && nestedError.code) ||
    (status === 401 ? SIWC_ERROR_CODES.invalidUser : fallbackCode);
  const param = typeof nestedError?.param === 'string' ? nestedError.param : undefined;
  const rawMessage =
    (typeof nestedError?.message === 'string' && nestedError.message) ||
    (typeof parsed?.detail === 'string' && parsed.detail) ||
    (rawBody.trim() ? rawBody.trim().slice(0, 240) : `HTTP ${status}`);

  const hint = CODE_HINTS[code];
  const message = hint ? `${hint}（${code}${param ? `: ${param}` : ''}）` : `${rawMessage}（${code}）`;

  return {
    status,
    code,
    param,
    requestId,
    message,
    body: {
      error: {
        message,
        type: status === 401 || status === 403 ? 'authentication_error' : 'api_error',
        code,
        ...(param ? { param } : {}),
        ...(requestId ? { request_id: requestId } : {}),
      },
    },
  };
}

export { parseResponsesSseStream, ResponsesStreamError } from './responses-sse';
export type { ResponsesSseHandlers, ResponsesSseResult } from './responses-sse';

export function createChatCompletionChunkSse(options: {
  id: string;
  created: number;
  model: string;
  deltaContent?: string;
  role?: 'assistant';
  finishReason?: 'stop' | null;
  usage?: ResponsesUsage;
}): string {
  const payload: Record<string, unknown> = {
    id: options.id,
    object: 'chat.completion.chunk',
    created: options.created,
    model: options.model,
    choices: [
      {
        index: 0,
        delta: {
          ...(options.role ? { role: options.role } : {}),
          ...(options.deltaContent !== undefined ? { content: options.deltaContent } : {}),
        },
        finish_reason: options.finishReason ?? null,
      },
    ],
  };
  if (options.usage) {
    payload.usage = {
      prompt_tokens: options.usage.input_tokens,
      completion_tokens: options.usage.output_tokens,
      total_tokens: options.usage.total_tokens,
    };
  }
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export function createChatCompletionJson(options: {
  id?: string;
  created?: number;
  model: string;
  content: string;
  usage?: ResponsesUsage;
}): Record<string, unknown> {
  return {
    id: options.id ?? `chatcmpl-${randomUUID()}`,
    object: 'chat.completion',
    created: options.created ?? Math.floor(Date.now() / 1000),
    model: options.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: options.content,
        },
        finish_reason: 'stop',
      },
    ],
    ...(options.usage
      ? {
          usage: {
            prompt_tokens: options.usage.input_tokens,
            completion_tokens: options.usage.output_tokens,
            total_tokens: options.usage.total_tokens,
          },
        }
      : {}),
  };
}
