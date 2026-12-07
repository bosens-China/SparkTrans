import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgeApp } from '../src/app';
import { createLogger } from '../src/logger';
import { CredentialStore } from '../src/store/credentials';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-app-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Bridge Hono App', () => {
  it('enforces Origin restrictions and serves health, catalog, and OpenAPI docs', async () => {
    const dir = await makeTempDir();
    const { app } = createBridgeApp({
      port: 17455,
      dataDir: dir,
      fetchImpl: async () => new Response(null, { status: 503 }),
      logger: createLogger({ level: 'error' }),
    });

    const forbidden = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(forbidden.status).toBe(403);

    const allowedExt = await app.request('/api/health', {
      headers: { Origin: 'chrome-extension://abcdef123456' },
    });
    expect(allowedExt.status).toBe(200);
    expect(allowedExt.headers.get('access-control-allow-origin')).toBe('chrome-extension://abcdef123456');
    const healthJson = (await allowedExt.json()) as { code: string; data: { status: string; port: number } };
    expect(healthJson.code).toBe('OK');
    expect(healthJson.data.status).toBe('ok');
    expect(healthJson.data.port).toBe(17455);

    const catalogRes = await app.request('/api/catalog');
    expect(catalogRes.status).toBe(200);
    const catalogJson = (await catalogRes.json()) as { data: { providers: Array<{ id: string }> } };
    expect(catalogJson.data).toMatchObject({ source: 'bundled', refreshFailed: true });
    expect(catalogJson.data.providers.some((p) => p.id === 'openai')).toBe(true);

    const openApiRes = await app.request('/openapi.json');
    expect(openApiRes.status).toBe(200);
    const openApiJson = (await openApiRes.json()) as { openapi: string };
    expect(openApiJson.openapi).toBe('3.1.0');
  });

  it('translates /v1/models and /v1/chat/completions (streaming and JSON) via SIWC Responses API', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const hostId = await store.getHostId();
    await store.upsertAccount({
      clientId: 'oaiapp_live',
      email: 'alice@example.com',
      issuer: 'https://auth.openai.com',
      subject: 'sub_alice',
      label: 'Alice',
      extAgentHostId: hostId,
      idToken: 'idt_secret',
      accessToken: 'at_secret',
      refreshToken: 'rt_secret',
      tokenType: 'Bearer',
      expiresIn: 3600,
      expiresAt: Date.now() + 3600_000,
      earliestRefreshAt: null,
      scopes: ['openid', 'chatgpt.tokens.use.direct'],
      planUsageEnabled: true,
      signedIn: true,
      savedAt: new Date().toISOString(),
    });

    let resumeUpstream!: () => void;
    const afterHeartbeat = new Promise<void>((resolve) => {
      resumeUpstream = resolve;
    });
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://api.openai.com/v1/models') {
        return new Response(
          JSON.stringify({
            models: [
              { slug: 'gpt-5', display_name: 'GPT-5', visibility: 'list' },
              { slug: 'internal-only', display_name: 'Hidden', visibility: 'hide' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.openai.com/v1/responses') {
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        expect(parsedBody.store).toBe(false);
        expect(parsedBody.stream).toBe(true);
        expect(parsedBody.instructions).toBe('Translate to Chinese.');
        expect(parsedBody).not.toHaveProperty('temperature');

        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
            await afterHeartbeat;
            controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"你"}\n\n'));
            controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"好"}\n\n'));
            controller.enqueue(
              encoder.encode(
                'data: {"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}\n\n',
              ),
            );
            // Leave the connection open after the terminal event.
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app } = createBridgeApp({
      port: 17455,
      store,
      fetchImpl: fetchMock,
      logger: createLogger({ level: 'error' }),
    });

    const headers = { Authorization: `Bearer ${await store.getPairingKey()}` };
    for (const path of ['/api/auth/chatgpt/status', '/v1/models']) {
      const unpaired = await app.request(path, { headers: { Origin: 'chrome-extension://another' } });
      expect(unpaired.status).toBe(401);
    }
    // Status endpoint never leaks tokens
    const statusRes = await app.request('/api/auth/chatgpt/status', { headers });
    const statusText = await statusRes.text();
    expect(statusText).not.toContain('at_secret');
    expect(statusText).not.toContain('rt_secret');
    expect(statusText).not.toContain('idt_secret');

    const modelsRes = await app.request('/v1/models', { headers });
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { data: Array<{ id: string }> };
    expect(modelsJson.data.map((m) => m.id)).toEqual(['gpt-5']);

    // Streaming completion
    const streamRes = await app.request('/v1/chat/completions', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        stream: true,
        temperature: 0.3,
        messages: [
          { role: 'system', content: 'Translate to Chinese.' },
          { role: 'user', content: 'Hello' },
        ],
      }),
    });
    expect(streamRes.status).toBe(200);
    const reader = streamRes.clone().body!.getReader();
    await reader.read(); // initial assistant role
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toMatch(/^:/);
    } finally {
      resumeUpstream();
      reader.releaseLock();
    }
    const sseBody = await streamRes.text();
    expect(sseBody).toContain('"object":"chat.completion.chunk"');
    expect(sseBody).toContain('"content":"你好"');
    expect(sseBody).not.toContain('"content":"你"');
    expect(sseBody).toContain('"prompt_tokens":10');
    expect(sseBody).toContain('data: [DONE]');

    // Non-streaming JSON completion
    const jsonRes = await app.request('/v1/chat/completions', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5',
        stream: false,
        messages: [
          { role: 'system', content: 'Translate to Chinese.' },
          { role: 'user', content: 'Hello' },
        ],
      }),
    });
    expect(jsonRes.status).toBe(200);
    const jsonBody = (await jsonRes.json()) as {
      choices: Array<{ message: { content: string } }>;
      usage: { prompt_tokens: number; completion_tokens: number };
    };
    expect(jsonBody.choices[0]?.message.content).toBe('你好');
    expect(jsonBody.usage.prompt_tokens).toBe(10);
    expect(jsonBody.usage.completion_tokens).toBe(2);
    const code = 'subscription_sharing_usage_limit_exceeded';
    fetchMock.mockResolvedValueOnce(
      new Response('data: ' + JSON.stringify({ type: 'response.failed', response: { error: { code } } }) + '\n\n'),
    );
    const failed = await app.request('/v1/chat/completions', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-5', messages: [{ role: 'user', content: 'Hello' }] }),
    });
    expect(failed.status).toBe(429);
    expect(await failed.json()).toMatchObject({ error: { code } });
    const deleted = await app.request('/api/auth/chatgpt/accounts/oaiapp_live', { method: 'DELETE', headers });
    expect(await deleted.json()).toMatchObject({ data: { accounts: [], revokedRemotely: false } });
  });
});
