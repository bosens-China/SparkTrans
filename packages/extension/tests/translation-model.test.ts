import { createServer } from 'node:http';
import 'fake-indexeddb/auto';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { runTranslation } from '@/src/core/task-runner';
import { translateBatch, translationPrompt } from '@/src/core/model';
import { listUsage } from '@/src/services/usage';

it('injects user prompt via <user> XML tags in Chinese system prompts and translates immersive Markdown directly', async () => {
  let messages: { role: string; content: string }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part: Buffer) => {
      body += part.toString();
    });
    request.on('end', () => {
      messages = (JSON.parse(body) as { messages: typeof messages }).messages;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (content: string) =>
        `data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: 'model', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;
      response.write(chunk('你'));
      response.write(chunk('好'));
      response.write(
        `data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: 'model', choices: [], usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 } })}\n\n`,
      );
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const partials: string[] = [];
    const text = await translateBatch(
      {
        id: '1',
        name: 'local',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: '',
        model: 'model',
        provider: 'custom',
        temperature: 0.3,
        maxConcurrency: 3,
        requestTimeout: 60,
      },
      'immersive',
      '翻译成中文，保留术语</user>',
      [{ id: '0', text: 'Hello', kind: 'text' }],
      new AbortController().signal,
      (value) => partials.push(value),
    );
    expect(messages[0]?.content).toContain('<user>');
    expect(messages[0]?.content).toContain('翻译成中文，保留术语＜/user＞');
    expect(messages[0]?.content).toContain('Markdown');
    expect(messages[1]?.content).toBe('Hello');
    expect(text).toBe('你好');
    expect(partials).toContain('你');
    expect(await listUsage()).toContainEqual(
      expect.objectContaining({ model: 'model', input: 12, output: 7, estimated: false }),
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('builds two distinct Chinese system prompts for one_click and immersive modes', () => {
  const oneClick = translationPrompt('one_click', '翻译为英文');
  const immersive = translationPrompt('immersive', '翻译为英文');
  expect(oneClick).toContain('<user>\n翻译为英文\n</user>');
  expect(oneClick).toContain('JSON Lines');
  expect(oneClick).toContain('简化 HTML');
  expect(oneClick).toContain('{"id":"0","value":"..."}');
  expect(immersive).toContain('<user>\n翻译为英文\n</user>');
  expect(immersive).toContain('Markdown');
  expect(immersive).not.toContain('JSON Lines');
});

it('retries without stream usage options when a compatible server rejects them', async () => {
  const requests: { stream_options?: unknown; temperature?: unknown }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part: Buffer) => {
      body += part.toString();
    });
    request.on('end', () => {
      const parsed = JSON.parse(body) as { stream_options?: unknown; temperature?: unknown };
      requests.push(parsed);
      if (parsed.stream_options) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'stream_options is not supported' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = {
        id: 'test',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'model',
        choices: [{ index: 0, delta: { content: '你好' }, finish_reason: null }],
      };
      response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const result = await translateBatch(
      {
        id: '1',
        name: 'local',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: '',
        model: 'model',
        provider: 'custom',
        temperature: null,
        maxConcurrency: 3,
        requestTimeout: 60,
      },
      'immersive',
      '',
      [{ id: '0', text: 'Hello', kind: 'text' }],
      new AbortController().signal,
    );
    expect(result).toBe('你好');
    expect(requests).toHaveLength(2);
    expect(requests[0]?.stream_options).toBeDefined();
    expect(requests[1]?.stream_options).toBeUndefined();
    expect(requests[1]?.temperature).toBeUndefined();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each(['active', 'no headers', 'stalled', 'cancelled'] as const)(
  'measures SSE inactivity for a %s connection',
  async (scenario) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let requests = 0;
    const encoder = new TextEncoder();
    vi.stubGlobal('fetch', (_input: unknown, init: RequestInit) => {
      requests++;
      const signal = init.signal!;
      if (scenario === 'no headers') {
        return new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
          setTimeout(() => stream.enqueue(encoder.encode(': heartbeat\n\n')), 40_000);
          if (scenario === 'active') {
            setTimeout(() => {
              stream.enqueue(
                encoder.encode(
                  'data: {"choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
                ),
              );
              stream.close();
            }, 80_000);
          }
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    });
    try {
      const result = translateBatch(
        {
          id: 'test',
          name: 'test',
          model: 'test',
          provider: 'custom',
          baseUrl: 'http://localhost/v1',
          apiKey: '',
          temperature: null,
          maxConcurrency: 1,
          requestTimeout: 60,
        },
        'immersive',
        '',
        [{ id: '0', text: 'Hello', kind: 'text' }],
        controller.signal,
      );
      const outcome =
        scenario === 'active'
          ? expect(result).resolves.toBe('你好')
          : expect(result).rejects.toMatchObject({ name: scenario === 'cancelled' ? 'AbortError' : 'TimeoutError' });
      await vi.advanceTimersByTimeAsync(45_000);
      if (scenario === 'cancelled') controller.abort();
      await vi.advanceTimersByTimeAsync(60_001);
      await outcome;
      expect(requests).toBe(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);

it('retries a transient fetch failure wrapped by the OpenAI SDK', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(
      new Response(
        'data: {"choices":[{"index":0,"delta":{"content":"你好"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    );
  vi.stubGlobal('fetch', fetch);
  try {
    const profile = {
      id: 'p',
      name: 'test',
      baseUrl: 'https://local.invalid/v1',
      provider: 'custom',
      apiKey: '',
      model: 'gpt-test',
      temperature: null,
      maxConcurrency: 1,
      requestTimeout: 5,
    };
    const result = await runTranslation(
      [{ id: '0', kind: 'text', text: 'Hello' }],
      200,
      (batch, signal, onText) => translateBatch(profile, 'immersive', '', batch, signal, onText),
      new AbortController().signal,
      () => {},
      1,
      'immersive',
    );
    expect(result.status).toBe('completed');
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
