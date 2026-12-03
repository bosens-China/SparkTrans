import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono, type Context, type Next } from 'hono';
import { validator } from 'hono/validator';
import {
  BRIDGE_DEFAULTS,
  chatgptStartAuthInputSchema,
  type BridgeHealthData,
  type ChatGPTStatusData,
} from '@sparktrans/shared';
import { SIWC_RESOURCE, SiwcAuthService, SiwcError, type IdTokenVerifier } from './auth/siwc';
import { CatalogService } from './catalog/service';
import {
  chatCompletionsRequestSchema,
  chatRequestToResponsesBody,
  createChatCompletionChunkSse,
  createChatCompletionJson,
  mapSiwcUpstreamError,
  parseResponsesSseStream,
  ResponsesStreamError,
} from './gateway/responses-adapter';
import { createLogger, type Logger } from './logger';
import { buildOpenApiDocument, renderSwaggerHtml } from './openapi';
import { PairingCoordinator, type PairingPromptHandler } from './pairing/session';
import { CredentialStore, toAccountSummary } from './store/credentials';

export const BRIDGE_VERSION = '0.1.0';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderCallbackPage(options: { ok: boolean; title: string; detail: string }): string {
  const accent = options.ok ? '#16a34a' : '#dc2626';
  const badge = options.ok ? '已完成授权' : '授权未完成';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(options.title)} - SparkTrans</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: grid; place-items: center; min-height: 100vh;
      background: #f4f4f5; color: #18181b; padding: 24px;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #09090b; color: #f4f4f5; }
      .card { background: #18181b; border-color: #27272a; }
    }
    .card {
      max-width: 440px; width: 100%; background: #ffffff; border: 1px solid #e4e4e7;
      border-radius: 16px; padding: 28px; box-shadow: 0 8px 30px rgba(0,0,0,0.06);
    }
    .badge {
      display: inline-block; font-size: 12px; font-weight: 600; color: ${accent};
      background: color-mix(in srgb, ${accent} 12%, transparent);
      padding: 4px 10px; border-radius: 999px; margin-bottom: 12px;
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; font-size: 14px; line-height: 1.6; opacity: 0.85; }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">${escapeHtml(badge)}</div>
    <h1>${escapeHtml(options.title)}</h1>
    <p>${escapeHtml(options.detail)}</p>
  </main>
</body>
</html>`;
}

export function isAllowedOrigin(origin: string, port: number): boolean {
  if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
    return true;
  }
  return origin === `http://${BRIDGE_DEFAULTS.host}:${port}`;
}

function okResponse<T>(c: Context, data: T, message = 'OK', status: 200 | 201 = 200) {
  return c.json({ code: 'OK', message, data }, status);
}

function errResponse(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503,
  code: string,
  message: string,
) {
  return c.json({ code, message, data: null }, status);
}

function normalizeHttpErrorStatus(status: number): 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502 | 503 {
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 409 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503
  ) {
    return status;
  }
  return status >= 500 ? 502 : 400;
}

export interface BridgeAppDependencies {
  port?: number;
  dataDir?: string;
  store?: CredentialStore;
  catalog?: CatalogService;
  auth?: SiwcAuthService;
  logger?: Logger;
  fetchImpl?: typeof fetch;
  idTokenVerifier?: IdTokenVerifier;
  onPairingPrompt?: PairingPromptHandler;
  pairingTtlMs?: number;
}

export function createBridgeApp(deps: BridgeAppDependencies = {}) {
  const port = deps.port ?? BRIDGE_DEFAULTS.port;
  const logger = deps.logger ?? createLogger();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const store = deps.store ?? new CredentialStore(deps.dataDir);
  const catalog = deps.catalog ?? new CatalogService({ fetchImpl });
  const auth =
    deps.auth ??
    new SiwcAuthService({
      store,
      catalog,
      logger,
      port,
      fetchImpl,
      idTokenVerifier: deps.idTokenVerifier,
    });
  const pairing = new PairingCoordinator({
    store,
    onPrompt: deps.onPairingPrompt,
    ttlMs: deps.pairingTtlMs,
  });

  const buildStatus = async (): Promise<ChatGPTStatusData> => {
    const snapshot = await store.getSnapshot();
    return {
      hostId: snapshot.hostId,
      activeClientId: snapshot.activeClientId,
      accounts: snapshot.accounts.map((account) => toAccountSummary(account, snapshot.activeClientId)),
      hasPendingAuth: auth.hasPendingAuth,
    };
  };

  const apiRoutes = new Hono()
    .get('/health', async (c) => {
      const hostId = await store.getHostId();
      const bridgeUrl = `http://${BRIDGE_DEFAULTS.host}:${port}`;
      const data: BridgeHealthData = {
        status: 'ok',
        pairingRequired: true,
        interactivePairing: pairing.isInteractive,
        version: BRIDGE_VERSION,
        host: BRIDGE_DEFAULTS.host,
        port,
        bridgeUrl,
        openaiBaseUrl: `${bridgeUrl}/v1`,
        hostId,
      };
      return okResponse(c, data);
    })
    .post('/pairing/request', async (c) => {
      const origin = c.req.header('origin') ?? '';
      const data = pairing.requestPairing(origin);
      return okResponse(c, data);
    })
    .get('/pairing/status/:requestId', async (c) => {
      const origin = c.req.header('origin') ?? '';
      const data = await pairing.pollPairing(c.req.param('requestId'), origin);
      return okResponse(c, data);
    })
    .get('/catalog', async (c) => {
      const force = c.req.query('force') === 'true';
      const data = await catalog.getCatalog(force);
      return okResponse(c, data);
    })
    .get('/auth/chatgpt/status', async (c) => {
      return okResponse(c, await buildStatus());
    })
    .post(
      '/auth/chatgpt/start',
      validator('json', (value, c) => {
        const parsed = chatgptStartAuthInputSchema.safeParse(value ?? {});
        if (!parsed.success) {
          return errResponse(c, 400, 'INVALID_INPUT', '登录参数格式无效。');
        }
        return parsed.data;
      }),
      async (c) => {
        const input = c.req.valid('json');
        const data = await auth.startAuthorization(input);
        return okResponse(c, data);
      },
    )
    .post('/auth/chatgpt/accounts/:clientId/activate', async (c) => {
      const clientId = c.req.param('clientId');
      const updated = await store.setActiveAccount(clientId);
      if (!updated) {
        return errResponse(c, 404, 'ACCOUNT_NOT_FOUND', '未找到指定的 ChatGPT 账号。');
      }
      return okResponse(c, await buildStatus());
    })
    .post('/auth/chatgpt/accounts/:clientId/signout', async (c) => {
      const clientId = c.req.param('clientId');
      const result = await auth.signOutAccount(clientId);
      return okResponse(c, {
        clientId,
        revokedRemotely: result.revokedRemotely,
      });
    })
    .delete('/auth/chatgpt/accounts/:clientId', async (c) => {
      const clientId = c.req.param('clientId');
      await auth.deleteAccount(clientId);
      return okResponse(c, await buildStatus());
    })
    .get('/auth/chatgpt/models', async (c) => {
      const clientId = c.req.query('clientId') || undefined;
      const data = await auth.listAccountModels(clientId);
      return okResponse(c, data);
    });

  const app = new Hono();

  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin) {
      if (!isAllowedOrigin(origin, port)) {
        logger.warn('Rejected request from disallowed Origin', { origin });
        return errResponse(c, 403, 'FORBIDDEN_ORIGIN', '不允许的请求来源。');
      }
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
  });

  const requirePairing = async (c: Context, next: Next) => {
    const encoder = new TextEncoder();
    const supplied = encoder.encode(c.req.header('authorization') ?? '');
    const expected = encoder.encode(`Bearer ${await store.getPairingKey()}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      const message = '请在 SparkTrans 供应商设置中输入本地助手的配对密钥。';
      if (c.req.path.startsWith('/v1/'))
        return c.json({ error: { type: 'authentication_error', code: 'pairing_required', message } }, 401);
      return errResponse(c, 401, 'PAIRING_REQUIRED', message);
    }
    await next();
  };
  app.use('/api/auth/*', requirePairing);
  app.use('/v1/*', requirePairing);

  app.onError((error, c) => {
    if (error instanceof SiwcError || error instanceof ResponsesStreamError) {
      const status = normalizeHttpErrorStatus(error.status);
      if (c.req.path.startsWith('/v1/')) {
        return c.json(
          {
            error: {
              message: error.message,
              type: status === 401 || status === 403 ? 'authentication_error' : 'api_error',
              code: error.code,
              ...(error instanceof ResponsesStreamError && error.param ? { param: error.param } : {}),
            },
          },
          status,
        );
      }
      return errResponse(c, status, error.code, error.message);
    }

    logger.error('Unhandled bridge error', {
      path: c.req.path,
      error: error instanceof Error ? error.message : String(error),
    });
    if (c.req.path.startsWith('/v1/')) {
      return c.json(
        {
          error: {
            message: '本地助手处理请求时发生内部错误。',
            type: 'api_error',
            code: 'internal_error',
          },
        },
        500,
      );
    }
    return errResponse(c, 500, 'INTERNAL_ERROR', '服务内部错误，请查看本地助手日志。');
  });

  const rpc = app.route('/api', apiRoutes);

  app.get('/openapi.json', (c) => c.json(buildOpenApiDocument(port, BRIDGE_VERSION)));
  app.get('/docs', (c) => c.html(renderSwaggerHtml()));

  app.get(BRIDGE_DEFAULTS.callbackPath, async (c) => {
    const url = new URL(c.req.url);
    try {
      const { account, planUsageEnabled } = await auth.handleCallback(url.searchParams);
      const accountLabel = account.email || account.label;
      if (!planUsageEnabled) {
        return c.html(
          renderCallbackPage({
            ok: false,
            title: '已登录，但未授予 ChatGPT 套餐权限',
            detail: `账号 ${accountLabel} 已完成身份验证，但未勾选套餐额度共享权限。请返回 SparkTrans 扩展重新授权并允许使用 ChatGPT 套餐。`,
          }),
          200,
        );
      }
      return c.html(
        renderCallbackPage({
          ok: true,
          title: 'ChatGPT 登录成功',
          detail: `已连接账号 ${accountLabel}，可以关闭此页面并返回 SparkTrans 扩展选择模型开始翻译。`,
        }),
        200,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '登录回调处理失败，请返回扩展重试。';
      return c.html(
        renderCallbackPage({
          ok: false,
          title: 'ChatGPT 登录未完成',
          detail: message,
        }),
        error instanceof SiwcError && error.status === 400 ? 400 : 500,
      );
    }
  });

  app.get('/v1/models', async (c) => {
    const result = await auth.listAccountModels();
    return c.json({
      object: 'list',
      data: result.models.map((item) => ({
        id: item.slug,
        object: 'model',
        created: 0,
        owned_by: 'chatgpt-plan',
      })),
    });
  });

  app.post('/v1/chat/completions', async (c) => {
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

    const callUpstream = (token: string) =>
      fetchImpl(`${SIWC_RESOURCE}/responses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(requestBody),
        signal: c.req.raw.signal,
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
          usage: result.usage,
        }),
      );
    }

    const encoder = new TextEncoder();
    const upstreamBody = upstream.body;
    const sseStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const enqueue = (text: string) => controller.enqueue(encoder.encode(text));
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
            onDelta: (delta) => {
              enqueue(
                createChatCompletionChunkSse({
                  id: completionId,
                  created,
                  model,
                  deltaContent: delta,
                  finishReason: null,
                }),
              );
            },
          });
          enqueue(
            createChatCompletionChunkSse({
              id: completionId,
              created,
              model,
              finishReason: 'stop',
              usage: result.usage,
            }),
          );
          enqueue('data: [DONE]\n\n');
          controller.close();
        } catch (error) {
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

  return { app, rpc, store, catalog, auth, pairing, logger, port };
}

export type BridgeRpcType = ReturnType<typeof createBridgeApp>['rpc'];
