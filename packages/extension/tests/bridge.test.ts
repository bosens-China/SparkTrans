import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_DEFAULTS, SIWC_ERROR_CODES } from '@sparktrans/shared';
import {
  activateChatGPTAccount,
  deleteChatGPTAccount,
  exchangeBridgePairingCode,
  getBridgeHealth,
  getChatGPTStatus,
  listChatGPTModels,
  signOutChatGPTAccount,
  startChatGPTAuth,
} from '@/src/services/bridge';
import { settingsSchema } from '@/src/services/config';
import { connectionError } from '@/src/shared/errors';

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe('extension bridge integration', () => {
  it('defaults bridgeUrl and chatgptWelcomeSeen safely when parsing legacy settings', () => {
    const parsed = settingsSchema.parse({ profiles: [], activeProfileId: '' });
    expect(parsed.bridgeUrl).toBe(BRIDGE_DEFAULTS.url);
    expect(parsed.chatgptWelcomeSeen).toBe(false);
  });

  it('maps SIWC structured errors and local bridge connection failures to Chinese messages', () => {
    expect(
      connectionError({
        status: 429,
        code: SIWC_ERROR_CODES.usageLimitExceeded,
      }),
    ).toContain(BRIDGE_DEFAULTS.chatgptUsageUrl);

    expect(
      connectionError({
        status: 403,
        code: SIWC_ERROR_CODES.userNotEligible,
      }),
    ).toContain('不支持套餐共享');

    expect(connectionError(new TypeError('Failed to fetch http://127.0.0.1:17455/v1/chat/completions'))).toContain(
      'npx sparktrans-bridge',
    );
  });

  it('rejects non-loopback pairing before sending the code', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(exchangeBridgePairingCode('https://example.invalid', '12345678')).rejects.toThrow('本机');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('communicates with all local bridge API endpoints via Hono hc client', async () => {
    const statusPayload = {
      hostId: 'urn:uuid:1234',
      activeClientId: 'oaiapp_1',
      accounts: [
        {
          clientId: 'oaiapp_1',
          email: 'alice@example.com',
          subject: 'sub_1',
          label: 'Alice',
          planUsageEnabled: true,
          signedIn: true,
          active: true,
          expiresAt: Date.now() + 3600_000,
          savedAt: '2026-12-03T00:00:00.000Z',
        },
      ],
      hasPendingAuth: false,
    };

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/auth/') && req.headers.authorization !== 'Bearer fixture-key') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'PAIRING_REQUIRED', message: 'pairing required' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (url.pathname === '/api/health') {
        res.end(
          JSON.stringify({
            code: 'OK',
            message: 'OK',
            data: {
              status: 'ok',
              pairingRequired: true,
              version: '0.1.0',
              host: '127.0.0.1',
              port: 17455,
              bridgeUrl: 'http://127.0.0.1:17455',
              openaiBaseUrl: 'http://127.0.0.1:17455/v1',
              hostId: 'urn:uuid:1234',
            },
          }),
        );
        return;
      }
      if (url.pathname === '/api/pairing/exchange' && req.method === 'POST') {
        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += String(chunk);
        });
        req.on('end', () => {
          expect(JSON.parse(rawBody)).toEqual({ code: '12345678' });
          res.end(
            JSON.stringify({
              code: 'OK',
              message: 'OK',
              data: { pairingKey: 'fixture-key' },
            }),
          );
        });
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/status') {
        res.end(JSON.stringify({ code: 'OK', message: 'OK', data: statusPayload }));
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/start' && req.method === 'POST') {
        res.end(
          JSON.stringify({
            code: 'OK',
            message: 'OK',
            data: {
              authorizeUrl: 'https://auth.openai.com/api/accounts/authorize?state=s1',
              state: 's1',
              expiresAt: Date.now() + 60_000,
            },
          }),
        );
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/accounts/oaiapp_1/activate' && req.method === 'POST') {
        res.end(JSON.stringify({ code: 'OK', message: 'OK', data: statusPayload }));
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/accounts/oaiapp_1/signout' && req.method === 'POST') {
        res.end(
          JSON.stringify({
            code: 'OK',
            message: 'OK',
            data: { clientId: 'oaiapp_1', revokedRemotely: true },
          }),
        );
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/accounts/oaiapp_1' && req.method === 'DELETE') {
        res.end(
          JSON.stringify({
            code: 'OK',
            message: 'OK',
            data: { ...statusPayload, activeClientId: null, accounts: [] },
          }),
        );
        return;
      }
      if (url.pathname === '/api/auth/chatgpt/models' && req.method === 'GET') {
        expect(url.searchParams.get('clientId')).toBe('oaiapp_1');
        res.end(
          JSON.stringify({
            code: 'OK',
            message: 'OK',
            data: {
              models: [{ slug: 'gpt-5', displayName: 'GPT-5', contextLength: 128000 }],
              accountClientId: 'oaiapp_1',
              accountEmail: 'alice@example.com',
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const health = await getBridgeHealth(baseUrl);
    expect(health.status).toBe('ok');
    expect(health.pairingRequired).toBe(true);

    const pairingRes = await exchangeBridgePairingCode(baseUrl, '12345678');
    expect(pairingRes).toEqual({ pairingKey: 'fixture-key' });

    await expect(getChatGPTStatus(baseUrl)).rejects.toThrow('pairing required');
    const status = await getChatGPTStatus(baseUrl, 'fixture-key');
    expect(status.accounts).toHaveLength(1);

    const start = await startChatGPTAuth(baseUrl, {}, 'fixture-key');
    expect(start.state).toBe('s1');

    const activated = await activateChatGPTAccount(baseUrl, 'oaiapp_1', 'fixture-key');
    expect(activated.activeClientId).toBe('oaiapp_1');

    const models = await listChatGPTModels(baseUrl, 'oaiapp_1', 'fixture-key');
    expect(models.models[0]?.slug).toBe('gpt-5');

    const signedOut = await signOutChatGPTAccount(baseUrl, 'oaiapp_1', 'fixture-key');
    expect(signedOut.revokedRemotely).toBe(true);

    const deleted = await deleteChatGPTAccount(baseUrl, 'oaiapp_1', 'fixture-key');
    expect(deleted.accounts).toEqual([]);
  });
});
