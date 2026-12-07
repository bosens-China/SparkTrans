import { describe, expect, it } from 'vitest';
import {
  chatRequestToResponsesBody,
  createChatCompletionChunkSse,
  createChatCompletionJson,
  mapSiwcUpstreamError,
  parseResponsesSseStream,
  ResponsesStreamError,
  type ResponsesToolCallDelta,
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
  it.each(['\r', '\r\n', '\n'])('reads split SSE lines and stops at the completion event (%j)', async (eol) => {
    const complete = '{"type":"response.completed","response":{}}';
    const wire = [
      ': keepalive',
      '',
      'data: {"type":"response.output_text.delta",',
      'data: "delta":"OK"}',
      '',
      'data: ' + complete,
      '',
      'data: {"type":"response.failed"}',
      '',
      '',
    ].join(eol);
    const result = await parseResponsesSseStream(streamFromChunks([...wire]));
    expect(result.text).toBe('OK');
  });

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

  it('maps Chat Completions tools, tool_choice, assistant tool_calls and tool outputs to Responses API', () => {
    const body = chatRequestToResponsesBody({
      model: 'gpt-5',
      stream: true,
      tools: [
        {
          type: 'function',
          function: {
            name: 'get_dom_tree',
            description: 'Inspect page DOM tree',
            parameters: { type: 'object', properties: { maxDepth: { type: 'number' } } },
          },
        },
      ],
      tool_choice: { type: 'function', function: { name: 'get_dom_tree' } },
      messages: [
        { role: 'system', content: 'Be helpful.' },
        { role: 'user', content: 'Inspect the sidebar.' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'get_dom_tree', arguments: '{"maxDepth":3}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', content: 'body > aside#sidebar' },
      ],
    });

    expect(body).toEqual({
      model: 'gpt-5',
      instructions: 'Be helpful.',
      input: [
        { role: 'user', content: 'Inspect the sidebar.' },
        { type: 'function_call', call_id: 'call_1', name: 'get_dom_tree', arguments: '{"maxDepth":3}' },
        { type: 'function_call_output', call_id: 'call_1', output: 'body > aside#sidebar' },
      ],
      tools: [
        {
          type: 'function',
          name: 'get_dom_tree',
          description: 'Inspect page DOM tree',
          parameters: { type: 'object', properties: { maxDepth: { type: 'number' } } },
        },
      ],
      tool_choice: { type: 'function', name: 'get_dom_tree' },
      store: false,
      stream: true,
    });
  });

  it('parses streamed Responses API function calls and serializes Chat Completions chunks and JSON', async () => {
    const sse = streamFromChunks([
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_1","type":"function_call","call_id":"call_abc","name":"get_dom_html","arguments":""}}\n\n',
      'data: {"type":"response.function_call_arguments.delta","output_index":0,"item_id":"fc_1","delta":"{\\"nodeId\\":"}\n\n',
      'data: {"type":"response.function_call_arguments.delta","output_index":0,"item_id":"fc_1","delta":"\\"n1\\"}"}\n\n',
      'data: {"type":"response.function_call_arguments.done","output_index":0,"item_id":"fc_1","arguments":"{\\"nodeId\\":\\"n1\\"}"}\n\n',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":20,"output_tokens":9,"total_tokens":29}}}\n\n',
    ]);

    const deltas: ResponsesToolCallDelta[] = [];
    const result = await parseResponsesSseStream(sse, {
      onToolCallDelta: (delta) => deltas.push(delta),
    });

    expect(result.toolCalls).toEqual([{ id: 'call_abc', name: 'get_dom_html', arguments: '{"nodeId":"n1"}' }]);
    expect(deltas).toEqual([
      { index: 0, id: 'call_abc', name: 'get_dom_html', argumentsDelta: '' },
      { index: 0, argumentsDelta: '{"nodeId":' },
      { index: 0, argumentsDelta: '"n1"}' },
    ]);

    const chunk = createChatCompletionChunkSse({
      id: 'chatcmpl-1',
      created: 100,
      model: 'gpt-5',
      toolCallDelta: deltas[0],
    });
    expect(chunk).toContain('"tool_calls"');
    expect(chunk).toContain('"call_abc"');

    const json = createChatCompletionJson({
      id: 'chatcmpl-1',
      created: 100,
      model: 'gpt-5',
      content: '',
      toolCalls: result.toolCalls,
      usage: result.usage,
    }) as { choices: Array<{ finish_reason: string; message: { content: null; tool_calls: unknown[] } }> };
    expect(json.choices[0]?.finish_reason).toBe('tool_calls');
    expect(json.choices[0]?.message.content).toBeNull();
    expect(json.choices[0]?.message.tool_calls).toHaveLength(1);
  });

  it('forwards Responses API reasoning summary deltas as reasoning_content', async () => {
    const sse = streamFromChunks([
      'data: {"type":"response.reasoning_summary_text.delta","delta":"先分析网页结构"}\n\n',
      'data: {"type":"response.output_text.delta","delta":"最终结论"}\n\n',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":8,"total_tokens":18}}}\n\n',
    ]);
    const reasonings: string[] = [];
    const result = await parseResponsesSseStream(sse, {
      onReasoningDelta: (delta) => reasonings.push(delta),
    });
    expect(reasonings).toEqual(['先分析网页结构']);
    expect(result.reasoning).toBe('先分析网页结构');
    expect(result.text).toBe('最终结论');

    const chunk = createChatCompletionChunkSse({
      id: 'chatcmpl-r',
      created: 100,
      model: 'gpt-5',
      deltaReasoning: '先分析网页结构',
    });
    expect(chunk).toContain('"reasoning_content":"先分析网页结构"');
  });
});
