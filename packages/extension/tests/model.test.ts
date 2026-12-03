import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeBaseUrl, testConnection } from '@/src/core/model';

let server: ReturnType<typeof createServer> | undefined;
afterEach(
  () =>
    new Promise<void>((resolve) =>
      server
        ? server.close(() => {
            server = undefined;
            resolve();
          })
        : resolve(),
    ),
);

describe('OpenAI-compatible connection', () => {
  it('normalizes chat completions URLs', () => {
    expect(normalizeBaseUrl('https://example.test/v1/chat/completions/')).toBe('https://example.test/v1');
  });

  it('uses the configured endpoint and model', async () => {
    let path = '';
    let model = '';
    let authorization: string | undefined;
    server = createServer((request, response) => {
      path = request.url ?? '';
      authorization = request.headers.authorization;
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        model = (JSON.parse(body) as { model: string }).model;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            id: 'test',
            object: 'chat.completion',
            created: 1,
            model,
            choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    await testConnection({
      id: '1',
      name: 'local',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: '',
      model: 'test-model',
      provider: 'custom',
      temperature: 0.3,
      maxConcurrency: 3,
      requestTimeout: 60,
    });
    expect(path).toBe('/v1/chat/completions');
    expect(model).toBe('test-model');
    expect(authorization).toBeUndefined();
  });
});
