import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono, type Context, type Next } from 'hono';
import { validator } from 'hono/validator';
import {
  BRIDGE_DEFAULTS,
  bridgePairingExchangeInputSchema,
  chatgptStartAuthInputSchema,
  type BridgeHealthData,
  type ChatGPTStatusData,
} from '@sparktrans/shared';
import { SiwcAuthService, SiwcError, type IdTokenVerifier } from './auth/siwc';
import { CatalogService } from './catalog/service';
import { ResponsesStreamError } from './gateway/responses-adapter';
import { createChatCompletionsRoute } from './gateway/chat-completions';
import { normalizeHttpErrorStatus } from './gateway/http-status';
import { renderCallbackPage } from './auth/callback-page';
import { createLogger, type Logger } from './logger';
import { buildOpenApiDocument, renderSwaggerHtml } from './openapi';
import { PairingCodeManager, type PairingCodeChangeHandler } from './pairing/session';
import { CredentialStore, toAccountSummary } from './store/credentials';

function readBridgeVersion(): string {
  const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(raw) as { version: string }).version;
}

export const BRIDGE_VERSION: string = readBridgeVersion();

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

export interface BridgeAppDependencies {
  port?: number;
  dataDir?: string;
  store?: CredentialStore;
  catalog?: CatalogService;
  auth?: SiwcAuthService;
  logger?: Logger;
  fetchImpl?: typeof fetch;
  idTokenVerifier?: IdTokenVerifier;
  onPairingCodeChanged?: PairingCodeChangeHandler;
  pairingMaxAttempts?: number;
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
  const pairing = new PairingCodeManager({
    store,
    maxAttempts: deps.pairingMaxAttempts,
    onCodeChanged: deps.onPairingCodeChanged,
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
        version: BRIDGE_VERSION,
        host: BRIDGE_DEFAULTS.host,
        port,
        bridgeUrl,
        openaiBaseUrl: `${bridgeUrl}/v1`,
        hostId,
      };
      return okResponse(c, data);
    })
    .post(
      '/pairing/exchange',
      validator('json', (value, c) => {
        const parsed = bridgePairingExchangeInputSchema.safeParse(value ?? {});
        if (!parsed.success) {
          return errResponse(c, 400, 'INVALID_INPUT', '请输入终端显示的 8 位数字配对码。');
        }
        return parsed.data;
      }),
      async (c) => {
        const input = c.req.valid('json');
        const data = await pairing.exchange(input.code);
        return okResponse(c, data);
      },
    )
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
      const { revokedRemotely } = await auth.deleteAccount(clientId);
      return okResponse(c, { ...(await buildStatus()), revokedRemotely });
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
      const message = '请在 SparkTrans 供应商设置中输入本地助手终端显示的 8 位配对码。';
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

  app.route('/v1', createChatCompletionsRoute(auth, fetchImpl, logger));

  return { app, rpc, store, catalog, auth, pairing, logger, port };
}

export type BridgeRpcType = ReturnType<typeof createBridgeApp>['rpc'];
