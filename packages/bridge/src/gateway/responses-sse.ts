import { readSseData, SIWC_ERROR_CODES } from '@sparktrans/shared';
import {
  mapSiwcUpstreamError,
  type ResponsesToolCall,
  type ResponsesToolCallDelta,
  type ResponsesUsage,
} from './responses-adapter';

export interface ResponsesSseResult {
  text: string;
  reasoning: string;
  toolCalls: ResponsesToolCall[];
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
  onActivity?: () => void;
  onDelta?: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  onToolCallDelta?: (delta: ResponsesToolCallDelta) => void;
}

/**
 * Parses an OpenAI Responses API SSE stream (`store: false`, `stream: true`).
 * Rejects if `response.failed`, `response.incomplete`, `error` occurs, or stream closes without `response.completed`.
 */
export async function parseResponsesSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: ResponsesSseHandlers = {},
): Promise<ResponsesSseResult> {
  let text = '';
  let reasoning = '';
  let completed = false;
  let usage: ResponsesUsage | undefined;
  interface TrackedCall {
    index: number;
    itemId?: string;
    id: string;
    name: string;
    arguments: string;
  }
  const trackedCalls: TrackedCall[] = [];
  const callByKey = new Map<string, TrackedCall>();

  const findCall = (outputIndex: unknown, itemId: unknown): TrackedCall | undefined => {
    if (typeof outputIndex === 'number') {
      const byIdx = callByKey.get(`idx:${outputIndex}`);
      if (byIdx) return byIdx;
    }
    if (typeof itemId === 'string' && itemId) {
      return callByKey.get(`item:${itemId}`);
    }
    return undefined;
  };

  const registerCall = (
    outputIndex: unknown,
    itemId: unknown,
    callId: string,
    name: string,
    initialArgs: string,
  ): TrackedCall => {
    const existing = findCall(outputIndex, itemId);
    if (existing) {
      if (callId) existing.id = callId;
      if (name) existing.name = name;
      return existing;
    }
    const index = trackedCalls.length;
    const entry: TrackedCall = {
      index,
      itemId: typeof itemId === 'string' ? itemId : undefined,
      id: callId || `call_${index}`,
      name,
      arguments: initialArgs,
    };
    trackedCalls.push(entry);
    if (typeof outputIndex === 'number') callByKey.set(`idx:${outputIndex}`, entry);
    if (typeof itemId === 'string' && itemId) callByKey.set(`item:${itemId}`, entry);
    handlers.onToolCallDelta?.({
      index,
      id: entry.id,
      name: entry.name,
      argumentsDelta: initialArgs,
    });
    return entry;
  };

  const processData = (data: string) => {
    const payloadRaw = data.trim();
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

    if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : '';
      if (delta) {
        reasoning += delta;
        handlers.onReasoningDelta?.(delta);
      }
      return;
    }

    if (type === 'response.output_item.added') {
      const item =
        typeof event.item === 'object' && event.item !== null ? (event.item as Record<string, unknown>) : undefined;
      if (item?.type === 'function_call') {
        const callId =
          (typeof item.call_id === 'string' && item.call_id) || (typeof item.id === 'string' && item.id) || '';
        const name = typeof item.name === 'string' ? item.name : '';
        const initialArgs = typeof item.arguments === 'string' ? item.arguments : '';
        registerCall(event.output_index, item.id, callId, name, initialArgs);
      }
      return;
    }

    if (type === 'response.function_call_arguments.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : '';
      if (!delta) return;
      const entry =
        findCall(event.output_index, event.item_id) ?? registerCall(event.output_index, event.item_id, '', '', '');
      entry.arguments += delta;
      handlers.onToolCallDelta?.({ index: entry.index, argumentsDelta: delta });
      return;
    }

    if (type === 'response.function_call_arguments.done') {
      const finalArgs = typeof event.arguments === 'string' ? event.arguments : '';
      const entry = findCall(event.output_index, event.item_id);
      if (entry) {
        if (finalArgs && !entry.arguments) {
          entry.arguments = finalArgs;
          handlers.onToolCallDelta?.({ index: entry.index, argumentsDelta: finalArgs });
        } else if (finalArgs) {
          entry.arguments = finalArgs;
        }
      }
      return;
    }

    if (type === 'response.output_item.done') {
      const item =
        typeof event.item === 'object' && event.item !== null ? (event.item as Record<string, unknown>) : undefined;
      if (item?.type === 'function_call') {
        const callId =
          (typeof item.call_id === 'string' && item.call_id) || (typeof item.id === 'string' && item.id) || '';
        const name = typeof item.name === 'string' ? item.name : '';
        const finalArgs = typeof item.arguments === 'string' ? item.arguments : '';
        const existing = findCall(event.output_index, item.id);
        if (!existing) {
          registerCall(event.output_index, item.id, callId, name, finalArgs);
        } else {
          if (callId) existing.id = callId;
          if (name) existing.name = name;
          if (finalArgs && !existing.arguments) {
            existing.arguments = finalArgs;
            handlers.onToolCallDelta?.({ index: existing.index, argumentsDelta: finalArgs });
          } else if (finalArgs) {
            existing.arguments = finalArgs;
          }
        }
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

  await readSseData(body, processData, () => completed, handlers.onActivity);
  if (!completed) {
    throw new ResponsesStreamError('incomplete_stream', '模型流式响应意外中断（未收到 response.completed）。', 502);
  }

  return {
    text,
    reasoning,
    toolCalls: trackedCalls.map(({ id, name, arguments: args }) => ({ id, name, arguments: args })),
    usage,
  };
}
