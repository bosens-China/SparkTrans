import { SIWC_ERROR_CODES } from '@sparktrans/shared';
import { mapSiwcUpstreamError, type ResponsesUsage } from './responses-adapter';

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
  onActivity?: () => void;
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

  let reachedEnd = false;
  try {
    while (!completed) {
      const { done, value } = await reader.read();
      if (done) {
        reachedEnd = true;
        break;
      }
      if (value.byteLength) handlers.onActivity?.();
      buffer += decoder.decode(value, { stream: true });
      let separatorIndex = findSseFrameSeparator(buffer);
      while (!completed && separatorIndex !== -1) {
        const { index, length } = separatorIndex;
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + length);
        processFrame(frame);
        separatorIndex = findSseFrameSeparator(buffer);
      }
    }

    if (reachedEnd) {
      buffer += decoder.decode();
      if (buffer.trim()) processFrame(buffer);
    }

    if (!completed) {
      throw new ResponsesStreamError('incomplete_stream', '模型流式响应意外中断（未收到 response.completed）。', 502);
    }

    return { text, usage };
  } finally {
    if (!reachedEnd) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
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
