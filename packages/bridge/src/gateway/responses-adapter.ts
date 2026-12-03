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

export interface ResponsesSseResult {
  text: string;
  usage?: ResponsesUsage;
}

export class ResponsesStreamError extends Error {
  readonly code: string;
  readonly param?: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502, param?: string) {
    super(message);
    this.name = 'ResponsesStreamError';
    this.code = code;
    this.status = status;
    this.param = param;
  }
}

export interface ResponsesSseHandlers {
  onDelta?: (delta: string) => void;
}

/**
 * Parses an OpenAI Responses API SSE stream (`store: false`, `stream: true`).
 * Rejects if `response.failed`, `response.incomplete`, `error` occurs, or stream closes without `response.completed`.
 */
export async function parseResponsesSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: ResponsesSseHandlers = {},
): Promise<ResponsesSseResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let completed = false;
  let usage: ResponsesUsage | undefined;

  const processFrame = (frame: string) => {
    const lines = frame.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const payloadRaw = dataLines.join('\n').trim();
    if (!payloadRaw || payloadRaw === '[DONE]') return;

    let event: Record<string, unknown>;
    try {
      const parsed = JSON.parse(payloadRaw);
      if (typeof parsed !== 'object' || parsed === null) return;
      event = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof event.type === 'string' ? event.type : '';
    if (type === 'response.output_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : '';
      if (delta) {
        text += delta;
        handlers.onDelta?.(delta);
      }
      return;
    }

    if (type === 'response.completed') {
      completed = true;
      const responseObj =
        typeof event.response === 'object' && event.response !== null
          ? (event.response as Record<string, unknown>)
          : undefined;
      const usageObj =
        responseObj && typeof responseObj.usage === 'object' && responseObj.usage !== null
          ? (responseObj.usage as Record<string, unknown>)
          : undefined;
      if (usageObj && typeof usageObj.input_tokens === 'number' && typeof usageObj.output_tokens === 'number') {
        usage = {
          input_tokens: usageObj.input_tokens,
          output_tokens: usageObj.output_tokens,
          total_tokens:
            typeof usageObj.total_tokens === 'number'
              ? usageObj.total_tokens
              : usageObj.input_tokens + usageObj.output_tokens,
        };
      }
      return;
    }

    if (type === 'response.failed') {
      const responseObj =
        typeof event.response === 'object' && event.response !== null
          ? (event.response as Record<string, unknown>)
          : undefined;
      const errorObj =
        responseObj && typeof responseObj.error === 'object' && responseObj.error !== null
          ? (responseObj.error as Record<string, unknown>)
          : undefined;
      const code = typeof errorObj?.code === 'string' ? errorObj.code : 'response_failed';
      const param = typeof errorObj?.param === 'string' ? errorObj.param : undefined;
      const rawMessage = typeof errorObj?.message === 'string' ? errorObj.message : 'Responses stream failed';
      const status =
        code === SIWC_ERROR_CODES.usageLimitExceeded
          ? 429
          : code === SIWC_ERROR_CODES.invalidUser
            ? 401
            : code === SIWC_ERROR_CODES.userNotEligible || code === SIWC_ERROR_CODES.scopeNotAuthorized
              ? 403
              : 502;
      const mapped = mapSiwcUpstreamError(
        status,
        JSON.stringify({ error: { code, param, message: rawMessage } }),
        undefined,
        code,
      );
      throw new ResponsesStreamError(mapped.code, mapped.message, mapped.status, mapped.param);
    }

    if (type === 'response.incomplete' || type === 'error') {
      const errorObj =
        typeof event.error === 'object' && event.error !== null ? (event.error as Record<string, unknown>) : undefined;
      const code = typeof errorObj?.code === 'string' ? errorObj.code : type;
      const rawMessage =
        typeof errorObj?.message === 'string'
          ? errorObj.message
          : type === 'response.incomplete'
            ? '响应未完整结束（response.incomplete）。'
            : 'Responses 流式响应发生错误。';
      throw new ResponsesStreamError(code, rawMessage, 502);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIndex = findSseFrameSeparator(buffer);
    while (separatorIndex !== -1) {
      const { index, length } = separatorIndex;
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index + length);
      processFrame(frame);
      separatorIndex = findSseFrameSeparator(buffer);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    processFrame(buffer);
  }

  if (!completed) {
    throw new ResponsesStreamError('incomplete_stream', '模型流式响应意外中断（未收到 response.completed）。', 502);
  }

  return { text, usage };
}

function findSseFrameSeparator(buffer: string): { index: number; length: number } | -1 {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (lf === -1 && crlf === -1) return -1;
  if (lf !== -1 && (crlf === -1 || lf < crlf)) {
    return { index: lf, length: 2 };
  }
  return { index: crlf, length: 4 };
}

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
