import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { SIWC_RESOURCE, type SiwcAuthService } from '../auth/siwc';
import type { Logger } from '../logger';
import { normalizeHttpErrorStatus } from './http-status';
import {
  chatCompletionsRequestSchema,
  chatRequestToResponsesBody,
  createChatCompletionChunkSse,
  createChatCompletionJson,
  mapSiwcUpstreamError,
  parseResponsesSseStream,
  ResponsesStreamError,
} from './responses-adapter';

const deltaFlushIntervalMs = 50;
const deltaFlushChars = 256;

export function createChatCompletionsRoute(auth: SiwcAuthService, fetchImpl: typeof fetch, logger: Logger) {
  return new Hono().post('/chat/completions', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = chatCompletionsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: '请求体必须包含有效的 model 和 messages。',
            type: 'invalid_request_error',
            code: 'invalid_request',
          },
        },
        400,
      );
    }

    const requestBody = chatRequestToResponsesBody(parsed.data);
    let { accessToken, account } = await auth.ensureValidAccessToken(undefined, false);

    const downstream = new AbortController();
    const signal = AbortSignal.any([c.req.raw.signal, downstream.signal]);
    const callUpstream = (token: string) =>
      fetchImpl(`${SIWC_RESOURCE}/responses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(requestBody),
        signal,
      });

    let upstream = await callUpstream(accessToken);
    if (upstream.status === 401) {
      ({ accessToken, account } = await auth.ensureValidAccessToken(account.clientId, true));
      upstream = await callUpstream(accessToken);
    }

    const requestId = upstream.headers.get('x-request-id') ?? undefined;
    if (!upstream.ok) {
      const errorText = await upstream.text().catch(() => '');
      const mapped = mapSiwcUpstreamError(upstream.status, errorText, requestId);
      logger.warn('SIWC Responses upstream error', {
        status: mapped.status,
        code: mapped.code,
        requestId,
      });
      return c.json(mapped.body, normalizeHttpErrorStatus(mapped.status));
    }

    if (!upstream.body) {
      return c.json(
        {
          error: {
            message: '上游 Responses 接口未返回流数据。',
            type: 'api_error',
            code: 'empty_upstream_body',
          },
        },
        502,
      );
    }

    const completionId = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const model = parsed.data.model;

    if (!parsed.data.stream) {
      const result = await parseResponsesSseStream(upstream.body);
      return c.json(
        createChatCompletionJson({
          id: completionId,
          created,
          model,
          content: result.text,
          reasoning: result.reasoning,
          toolCalls: result.toolCalls,
          usage: result.usage,
        }),
      );
    }

    const encoder = new TextEncoder();
    const upstreamBody = upstream.body;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const sseStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const enqueue = (text: string) => controller.enqueue(encoder.encode(text));
        let pendingText = '';
        let pendingReasoning = '';
        const flush = (reportActivity = false) => {
          clearTimeout(flushTimer);
          flushTimer = undefined;
          if (downstream.signal.aborted) return;
          if (!pendingText && !pendingReasoning) {
            if (reportActivity) enqueue(': upstream activity\n\n');
            return;
          }
          if (pendingReasoning) {
            enqueue(
              createChatCompletionChunkSse({ id: completionId, created, model, deltaReasoning: pendingReasoning }),
            );
            pendingReasoning = '';
          }
          if (pendingText) {
            enqueue(createChatCompletionChunkSse({ id: completionId, created, model, deltaContent: pendingText }));
            pendingText = '';
          }
        };
        enqueue(
          createChatCompletionChunkSse({
            id: completionId,
            created,
            model,
            role: 'assistant',
            deltaContent: '',
            finishReason: null,
          }),
        );
        try {
          const result = await parseResponsesSseStream(upstreamBody, {
            onActivity: () => {
              if (!signal.aborted) flushTimer ??= setTimeout(() => flush(true), deltaFlushIntervalMs);
            },
            onDelta: (delta) => {
              if (downstream.signal.aborted) return;
              if (pendingReasoning) flush();
              pendingText += delta;
              if (pendingText.length >= deltaFlushChars) flush();
            },
            onReasoningDelta: (delta) => {
              if (downstream.signal.aborted) return;
              if (pendingText) flush();
              pendingReasoning += delta;
              if (pendingReasoning.length >= deltaFlushChars) flush();
            },
            onToolCallDelta: (toolCallDelta) => {
              if (downstream.signal.aborted) return;
              flush();
              enqueue(createChatCompletionChunkSse({ id: completionId, created, model, toolCallDelta }));
            },
          });
          if (downstream.signal.aborted) return;
          flush();
          enqueue(
            createChatCompletionChunkSse({
              id: completionId,
              created,
              model,
              finishReason: result.toolCalls.length > 0 ? 'tool_calls' : 'stop',
              usage: result.usage,
            }),
          );
          enqueue('data: [DONE]\n\n');
          controller.close();
        } catch (error) {
          if (downstream.signal.aborted) return;
          flush();
          const streamErr =
            error instanceof ResponsesStreamError
              ? {
                  message: error.message,
                  type: 'api_error',
                  code: error.code,
                  ...(error.param ? { param: error.param } : {}),
                }
              : {
                  message: error instanceof Error ? error.message : '流式响应中断。',
                  type: 'api_error',
                  code: 'stream_error',
                };
          logger.warn('SIWC Responses stream aborted', { code: streamErr.code, requestId });
          enqueue(`data: ${JSON.stringify({ error: streamErr })}\n\n`);
          controller.close();
        }
      },
      cancel() {
        clearTimeout(flushTimer);
        downstream.abort();
      },
    });

    return new Response(sseStream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });
}
