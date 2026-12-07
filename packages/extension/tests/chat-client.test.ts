import { expect, it } from 'vitest';
import { streamChatCompletion } from '@/src/core/chat-client';
import { profileSchema } from '@/src/services/config';

const profile = profileSchema.parse({
  id: 'local',
  name: 'local',
  model: 'test',
  apiKey: '',
  baseUrl: 'http://localhost:1234/v1',
});
const params = { profile, messages: [], signal: new AbortController().signal };

it.each(['\r', '\n', '\r\n'])('preserves literal think tags through SSE frames separated by %j', async (eol) => {
  const frames = ['说明：', '`<think>`', ' 后面仍是正文。'].map(
    (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }),
  );
  const wire = [': keepalive', '', ...frames.flatMap((frame) => [frame, '']), 'data: [DONE]'].join(eol);
  // Split through UTF-8 characters and CRLF pairs. The last event has no trailing empty line.
  const bytes = new TextEncoder().encode(wire);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const result = await streamChatCompletion({ ...params, fetchImpl: async () => new Response(body) });
  expect(result).toMatchObject({ reasoning: '', content: '说明：`<think>` 后面仍是正文。' });
});

it.each(['json', 'stream'])('prefers structured reasoning over leading tags in %s replies', async (format) => {
  const message = { reasoning_content: '分析', content: '<think>原文</think>' };
  const fetchImpl = async () =>
    format === 'json'
      ? Response.json({ choices: [{ message }] })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: message }] }) + '\n\ndata: [DONE]\n\n');
  const result = await streamChatCompletion({ ...params, fetchImpl });
  expect(result).toMatchObject({ reasoning: '分析', content: message.content });
});

it('uses a leading compatibility block only once and preserves tags in the answer', async () => {
  const content = '<think>分析</think>示例 <think> 是标签';
  const fetchImpl = async () => Response.json({ choices: [{ message: { content } }] });
  expect(await streamChatCompletion({ ...params, fetchImpl })).toMatchObject({
    reasoning: '分析',
    content: '示例 <think> 是标签',
  });
  const bridge = { ...profile, provider: 'chatgpt-bridge' };
  expect(await streamChatCompletion({ ...params, profile: bridge, fetchImpl })).toMatchObject({
    reasoning: '',
    content,
  });
});
