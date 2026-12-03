import { describe, expect, it } from 'vitest';
import {
  chatRequestToResponsesBody,
  mapSiwcUpstreamError,
  parseResponsesSseStream,
  ResponsesStreamError,
} from '../src/gateway/responses-adapter';

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('responses-adapter', () => {
  it('maps system/developer messages to instructions and strips unsupported SIWC fields', () => {
    const body = chatRequestToResponsesBody({
      model: 'gpt-5',
      messages: [
        { role: 'system', content: 'You are a translator.' },
        { role: 'developer', content: 'Preserve code blocks.' },
        { role: 'user', content: 'Hello world' },
        { role: 'assistant', content: '你好世界' },
        { role: 'user', content: [{ type: 'text', text: 'Next sentence' }] },
      ],
      stream: true,
      temperature: 0.3,
      top_p: 0.9,
      max_tokens: 1000,
      stream_options: { include_usage: true },
    });

    expect(body).toEqual({
      model: 'gpt-5',
      instructions: 'You are a translator.\n\nPreserve code blocks.',
      input: [
        { role: 'user', content: 'Hello world' },
        { role: 'assistant', content: '你好世界' },
        { role: 'user', content: 'Next sentence' },
      ],
      store: false,
      stream: true,
    });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('stream_options');
  });

  it('parses chunked SSE deltas and extracts usage on response.completed', async () => {
    const sse = streamFromChunks([
      'event: response.created\ndata: {"type":"response.created"}\n\n',
      'data: {"type":"response.output_text.delta","delta":"你好"}\n',
      '\ndata: {"type":"response.output_text.del',
      'ta","delta":"，世界"}\n\n',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":12,"output_tokens":5,"total_tokens":17}}}\n\n',
    ]);

    const deltas: string[] = [];
    const result = await parseResponsesSseStream(sse, {
      onDelta: (delta) => deltas.push(delta),
    });

    expect(deltas).toEqual(['你好', '，世界']);
    expect(result.text).toBe('你好，世界');
    expect(result.usage).toEqual({ input_tokens: 12, output_tokens: 5, total_tokens: 17 });
  });

  it('rejects streams ending with response.failed or without response.completed', async () => {
    const failedSse = streamFromChunks([
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
      'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"Limit reached"}}}\n\n',
    ]);

    await expect(parseResponsesSseStream(failedSse)).rejects.toMatchObject({
      code: 'subscription_sharing_usage_limit_exceeded',
      status: 429,
    });

    const truncatedSse = streamFromChunks(['data: {"type":"response.output_text.delta","delta":"partial"}\n\n']);
    await expect(parseResponsesSseStream(truncatedSse)).rejects.toThrowError(ResponsesStreamError);
  });

  it('maps pre-stream upstream SIWC errors cleanly', () => {
    const mapped = mapSiwcUpstreamError(
      429,
      JSON.stringify({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Quota exceeded' } }),
      'req_123',
    );
    expect(mapped.status).toBe(429);
    expect(mapped.code).toBe('subscription_sharing_usage_limit_exceeded');
    expect(mapped.message).toContain('https://chatgpt.com/settings/usage');
    expect(mapped.body.error.request_id).toBe('req_123');
  });
});
