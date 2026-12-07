import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SIWC_ERROR_CODES } from '@sparktrans/shared';

const chatMessageContentPartSchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
  })
  .passthrough();

const chatToolCallSchema = z.object({
  id: z.string().min(1),
  type: z.literal('function'),
  function: z.object({
    name: z.string().min(1),
    arguments: z.string(),
  }),
});

const chatToolSchema = z.object({
  type: z.literal('function'),
  function: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    strict: z.boolean().optional(),
  }),
});

const chatToolChoiceSchema = z.union([
  z.enum(['none', 'auto', 'required']),
  z.object({
    type: z.literal('function'),
    function: z.object({ name: z.string().min(1) }),
  }),
]);

const chatMessageSchema = z.object({
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  content: z
    .union([z.string(), z.array(chatMessageContentPartSchema), z.null()])
    .optional()
    .default(null),
  tool_calls: z.array(chatToolCallSchema).optional(),
  tool_call_id: z.string().optional(),
});

export const chatCompletionsRequestSchema = z
  .object({
    model: z.string().min(1),
    messages: z.array(chatMessageSchema).min(1),
    stream: z.boolean().optional().default(false),
    tools: z.array(chatToolSchema).optional(),
    tool_choice: chatToolChoiceSchema.optional(),
  })
  .passthrough();

export type ChatCompletionsRequest = z.infer<typeof chatCompletionsRequestSchema>;

export type SiwcResponsesInputItem =
  | { role: 'user' | 'assistant'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

export interface SiwcResponsesFunctionTool {
  type: 'function';
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  strict?: boolean;
}

export interface SiwcResponsesRequestBody {
  model: string;
  instructions?: string;
  input: SiwcResponsesInputItem[];
  tools?: SiwcResponsesFunctionTool[];
  tool_choice?: 'none' | 'auto' | 'required' | { type: 'function'; name: string };
  store: false;
  stream: true;
}

export interface ResponsesToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ResponsesToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta?: string;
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
  const input: SiwcResponsesInputItem[] = [];

  for (const message of request.messages) {
    const text = extractTextContent(message.content ?? null);
    if (message.role === 'system' || message.role === 'developer') {
      if (text) instructionParts.push(text);
    } else if (message.role === 'user') {
      input.push({ role: 'user', content: text });
    } else if (message.role === 'assistant') {
      const toolCalls = message.tool_calls ?? [];
      if (text || toolCalls.length === 0) {
        input.push({ role: 'assistant', content: text });
      }
      for (const toolCall of toolCalls) {
        input.push({
          type: 'function_call',
          call_id: toolCall.id,
          name: toolCall.function.name,
          arguments: toolCall.function.arguments,
        });
      }
    } else if (message.role === 'tool' && message.tool_call_id) {
      input.push({
        type: 'function_call_output',
        call_id: message.tool_call_id,
        output: text,
      });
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
  if (request.tools?.length) {
    body.tools = request.tools.map((tool) => ({
      type: 'function',
      name: tool.function.name,
      ...(tool.function.description !== undefined ? { description: tool.function.description } : {}),
      ...(tool.function.parameters !== undefined ? { parameters: tool.function.parameters } : {}),
      ...(tool.function.strict !== undefined ? { strict: tool.function.strict } : {}),
    }));
  }
  if (request.tool_choice !== undefined) {
    body.tool_choice =
      typeof request.tool_choice === 'string'
        ? request.tool_choice
        : { type: 'function', name: request.tool_choice.function.name };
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
  deltaReasoning?: string;
  toolCallDelta?: ResponsesToolCallDelta;
  role?: 'assistant';
  finishReason?: 'stop' | 'tool_calls' | null;
  usage?: ResponsesUsage;
}): string {
  const delta: Record<string, unknown> = {
    ...(options.role ? { role: options.role } : {}),
    ...(options.deltaReasoning !== undefined ? { reasoning_content: options.deltaReasoning } : {}),
    ...(options.deltaContent !== undefined ? { content: options.deltaContent } : {}),
  };
  if (options.toolCallDelta) {
    const fn: Record<string, unknown> = {};
    if (options.toolCallDelta.name !== undefined) fn.name = options.toolCallDelta.name;
    if (options.toolCallDelta.argumentsDelta !== undefined) fn.arguments = options.toolCallDelta.argumentsDelta;
    delta.tool_calls = [
      {
        index: options.toolCallDelta.index,
        ...(options.toolCallDelta.id ? { id: options.toolCallDelta.id, type: 'function' } : {}),
        ...(Object.keys(fn).length > 0 ? { function: fn } : {}),
      },
    ];
  }
  const payload: Record<string, unknown> = {
    id: options.id,
    object: 'chat.completion.chunk',
    created: options.created,
    model: options.model,
    choices: [
      {
        index: 0,
        delta,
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
  reasoning?: string;
  toolCalls?: ResponsesToolCall[];
  usage?: ResponsesUsage;
}): Record<string, unknown> {
  const hasTools = Boolean(options.toolCalls?.length);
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
          content: hasTools && !options.content ? null : options.content,
          ...(options.reasoning ? { reasoning_content: options.reasoning } : {}),
          ...(hasTools
            ? {
                tool_calls: options.toolCalls!.map((tc) => ({
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: tc.arguments },
                })),
              }
            : {}),
        },
        finish_reason: hasTools ? 'tool_calls' : 'stop',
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
