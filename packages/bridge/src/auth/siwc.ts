import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import {
  BRIDGE_DEFAULTS,
  SIWC_ERROR_CODES,
  type ChatGPTModelItem,
  type ChatGPTModelsData,
  type ChatGPTStartAuthData,
  type ChatGPTStartAuthInput,
} from '@sparktrans/shared';
import type { CatalogService } from '../catalog/service';
import type { Logger } from '../logger';
import type { CredentialStore, StoredChatGPTAccount } from '../store/credentials';

export const SIWC_ISSUER = 'https://auth.openai.com';
export const SIWC_DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration';
export const SIWC_AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const SIWC_TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
export const SIWC_RESOURCE = 'https://api.openai.com/v1';
export const SIWC_DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const SIWC_PLAN_USAGE_SCOPE = 'chatgpt.tokens.use.direct';
export const SIWC_REQUESTED_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  SIWC_PLAN_USAGE_SCOPE,
].join(' ');

const PENDING_AUTH_TTL_MS = 10 * 60 * 1000;
const REFRESH_LEEWAY_MS = 5 * 60 * 1000;
const TOKEN_REQUEST_TIMEOUT_MS = 20_000;
const REVOCATION_RETRY_DELAYS_MS = [250, 750];

interface PendingAuthAttempt {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  isNewRegistration: boolean;
  clientId?: string;
  expectedSubject?: string;
  label?: string;
  expiresAt: number;
}

export interface VerifiedIdTokenClaims {
  sub: string;
  email?: string;
  nonce?: string;
}

export type IdTokenVerifier = (idToken: string, expectedAudience: string) => Promise<VerifiedIdTokenClaims>;

interface OidcDiscoveryMetadata {
  jwks_uri: string;
  revocation_endpoint?: string;
}

const discoverySchema = z.object({
  jwks_uri: z.string().url(),
  revocation_endpoint: z.string().url().optional(),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string().default('Bearer'),
  expires_in: z.number().nonnegative().default(3600),
  scope: z.string().default(''),
  earliest_refresh_at: z.number().nonnegative().optional(),
});

const oauthErrorSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
  detail: z.string().optional(),
});

const siwcModelsResponseSchema = z.object({
  models: z
    .array(
      z.object({
        slug: z.string().min(1),
        display_name: z.string().min(1).optional(),
        visibility: z.string().optional(),
      }),
    )
    .optional(),
  data: z
    .array(
      z.object({
        id: z.string().min(1),
      }),
    )
    .optional(),
});

const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

export class SiwcError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'SiwcError';
    this.code = code;
    this.status = status;
  }
}

function randomBase64Url(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface SiwcAuthServiceOptions {
  store: CredentialStore;
  catalog: CatalogService;
  logger: Logger;
  port: number;
  fetchImpl?: typeof fetch;
  idTokenVerifier?: IdTokenVerifier;
}

export class SiwcAuthService {
  private readonly store: CredentialStore;
  private readonly catalog: CatalogService;
  private readonly logger: Logger;
  private readonly port: number;
  private readonly fetchImpl: typeof fetch;
  private readonly customIdTokenVerifier?: IdTokenVerifier;
  private readonly pendingAttempts = new Map<string, PendingAuthAttempt>();
  private readonly refreshInFlight = new Map<string, Promise<string>>();
  private discoveryCache: OidcDiscoveryMetadata | null = null;
  private jwksCache: { uri: string; jwks: ReturnType<typeof createRemoteJWKSet> } | null = null;

  constructor(options: SiwcAuthServiceOptions) {
    this.store = options.store;
    this.catalog = options.catalog;
    this.logger = options.logger;
    this.port = options.port;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.customIdTokenVerifier = options.idTokenVerifier;
  }

  get hasPendingAuth(): boolean {
    this.pruneExpiredAttempts();
    return this.pendingAttempts.size > 0;
  }

  private pruneExpiredAttempts(): void {
    const now = Date.now();
    for (const [state, attempt] of this.pendingAttempts.entries()) {
      if (attempt.expiresAt <= now) {
        this.pendingAttempts.delete(state);
      }
    }
  }

  private redirectUri(): string {
    return `http://${BRIDGE_DEFAULTS.host}:${this.port}${BRIDGE_DEFAULTS.callbackPath}`;
  }

  private async getDiscovery(): Promise<OidcDiscoveryMetadata> {
    if (this.discoveryCache) return this.discoveryCache;
    const response = await this.fetchImpl(SIWC_DISCOVERY_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new SiwcError('oidc_discovery_failed', 502, `无法读取 OpenAI OIDC 配置（HTTP ${response.status}）。`);
    }
    const parsed = discoverySchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new SiwcError('oidc_discovery_invalid', 502, 'OpenAI OIDC 配置格式无效。');
    }
    this.discoveryCache = parsed.data;
    return parsed.data;
  }

  private async verifyIdToken(
    idToken: string,
    expectedAudience: string,
    expectedNonce: string,
  ): Promise<VerifiedIdTokenClaims> {
    let claims: VerifiedIdTokenClaims;
    if (this.customIdTokenVerifier) {
      claims = await this.customIdTokenVerifier(idToken, expectedAudience);
    } else {
      const discovery = await this.getDiscovery();
      if (!this.jwksCache || this.jwksCache.uri !== discovery.jwks_uri) {
        this.jwksCache = {
          uri: discovery.jwks_uri,
          jwks: createRemoteJWKSet(new URL(discovery.jwks_uri)),
        };
      }
      const { payload } = await jwtVerify(idToken, this.jwksCache.jwks, {
        issuer: SIWC_ISSUER,
        audience: expectedAudience,
      });
      if (typeof payload.sub !== 'string' || !payload.sub) {
        throw new SiwcError('invalid_id_token', 401, 'ID Token 缺少有效的 sub 标识。');
      }
      claims = {
        sub: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
        nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
      };
    }

    if (claims.nonce !== expectedNonce) {
      throw new SiwcError('invalid_nonce', 401, 'ID Token nonce 校验失败。');
    }
    return claims;
  }

  async startAuthorization(input: ChatGPTStartAuthInput = {}): Promise<ChatGPTStartAuthData> {
    this.pruneExpiredAttempts();
    const hostId = await this.store.getHostId();
    const existing = input.clientId ? await this.store.getAccount(input.clientId) : null;
    if (input.clientId && !existing) {
      throw new SiwcError('account_not_found', 404, '未找到指定的 ChatGPT 账号注册信息。');
    }

    const state = randomBase64Url(32);
    const nonce = randomBase64Url(32);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = pkceChallenge(codeVerifier);
    const redirectUri = this.redirectUri();
    const isNewRegistration = !existing;
    const expiresAt = Date.now() + PENDING_AUTH_TTL_MS;

    this.pendingAttempts.set(state, {
      state,
      nonce,
      codeVerifier,
      redirectUri,
      isNewRegistration,
      clientId: existing?.clientId,
      expectedSubject: existing?.subject,
      label: input.label ?? existing?.label,
      expiresAt,
    });

    const params = new URLSearchParams();
    params.set('client_id', existing ? existing.clientId : SIWC_DYNAMIC_CLIENT_ID);
    if (!existing) {
      params.set('agent_name_hint', BRIDGE_DEFAULTS.agentNameHint);
    }
    params.set('ext_agent_host_id', hostId);
    if (existing?.idToken) {
      params.set('id_token_hint', existing.idToken);
    }
    if (existing?.email) {
      params.set('login_hint', existing.email);
    }
    if (input.forceConsent) {
      params.set('prompt', 'consent');
    }
    params.set('response_type', 'code');
    params.set('redirect_uri', redirectUri);
    params.set('scope', SIWC_REQUESTED_SCOPES);
    params.set('resource', SIWC_RESOURCE);
    params.set('state', state);
    params.set('nonce', nonce);
    params.set('code_challenge_method', 'S256');
    params.set('code_challenge', codeChallenge);

    const authorizeUrl = `${SIWC_AUTHORIZE_URL}?${params.toString()}`;
    this.logger.info('Prepared Sign in with ChatGPT authorization URL', {
      isNewRegistration,
      clientId: existing?.clientId ?? SIWC_DYNAMIC_CLIENT_ID,
    });
    return { authorizeUrl, state, expiresAt };
  }

  async handleCallback(query: URLSearchParams): Promise<{
    account: StoredChatGPTAccount;
    planUsageEnabled: boolean;
  }> {
    this.pruneExpiredAttempts();
    const state = query.get('state') ?? '';
    const attempt = state ? this.pendingAttempts.get(state) : undefined;
    if (!attempt) {
      throw new SiwcError('invalid_state', 400, '登录状态已过期或无效，请重新在扩展中发起登录。');
    }
    this.pendingAttempts.delete(state);

    const oauthError = query.get('error');
    if (oauthError) {
      const description = query.get('error_description');
      const message =
        oauthError === 'access_denied'
          ? '用户取消了授权或未开启 ChatGPT 套餐额度权限。'
          : `授权失败（${oauthError}）${description ? `：${description}` : ''}`;
      throw new SiwcError(oauthError, 400, message);
    }

    const code = query.get('code');
    if (!code) {
      throw new SiwcError('missing_code', 400, '回调缺少授权码（code）。');
    }

    const callbackClientId = query.get('client_id') ?? undefined;
    let issuedClientId: string;
    if (attempt.isNewRegistration) {
      if (!callbackClientId || callbackClientId === SIWC_DYNAMIC_CLIENT_ID) {
        throw new SiwcError('incomplete_registration', 400, '未收到有效的注册 client_id，请重试登录。');
      }
      issuedClientId = callbackClientId;
    } else {
      if (callbackClientId && callbackClientId !== attempt.clientId) {
        throw new SiwcError('client_id_mismatch', 400, '回调 client_id 与当前选定账号不匹配，已拒绝此次结果。');
      }
      issuedClientId = attempt.clientId!;
    }

    const tokenForm = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: issuedClientId,
      code,
      code_verifier: attempt.codeVerifier,
      redirect_uri: attempt.redirectUri,
      resource: SIWC_RESOURCE,
    });

    const tokenResponse = await this.fetchImpl(SIWC_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: tokenForm.toString(),
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });

    const tokenBody = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) {
      const errParsed = oauthErrorSchema.safeParse(tokenBody);
      const errCode = errParsed.success ? (errParsed.data.error ?? 'token_exchange_failed') : 'token_exchange_failed';
      throw new SiwcError(errCode, tokenResponse.status, `令牌交换失败（${errCode}）。`);
    }

    const parsedTokens = tokenResponseSchema.safeParse(tokenBody);
    if (!parsedTokens.success || !parsedTokens.data.id_token) {
      throw new SiwcError('invalid_token_response', 502, '令牌响应缺少必要字段（access_token 或 id_token）。');
    }

    const claims = await this.verifyIdToken(parsedTokens.data.id_token, issuedClientId, attempt.nonce);
    if (!attempt.isNewRegistration && attempt.expectedSubject && claims.sub !== attempt.expectedSubject) {
      throw new SiwcError('account_mismatch', 403, '登录的 ChatGPT 账号与当前选中账号不一致，未覆盖凭证。');
    }

    const scopes = parsedTokens.data.scope
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const planUsageEnabled = scopes.includes(SIWC_PLAN_USAGE_SCOPE);
    const hostId = await this.store.getHostId();
    const now = Date.now();
    const email = claims.email ?? '';
    const existing = await this.store.getAccount(issuedClientId);
    const label = attempt.label ?? existing?.label ?? (email || `ChatGPT (${issuedClientId.slice(0, 10)})`);

    const record: StoredChatGPTAccount = {
      clientId: issuedClientId,
      email,
      issuer: SIWC_ISSUER,
      subject: claims.sub,
      label,
      extAgentHostId: hostId,
      idToken: parsedTokens.data.id_token,
      accessToken: parsedTokens.data.access_token,
      refreshToken: parsedTokens.data.refresh_token ?? existing?.refreshToken ?? null,
      tokenType: parsedTokens.data.token_type,
      expiresIn: parsedTokens.data.expires_in,
      expiresAt: now + parsedTokens.data.expires_in * 1000,
      earliestRefreshAt: parsedTokens.data.earliest_refresh_at ?? null,
      scopes,
      planUsageEnabled,
      signedIn: true,
      savedAt: new Date(now).toISOString(),
    };

    await this.store.upsertAccount(record, true);
    this.logger.info('Completed Sign in with ChatGPT callback', {
      clientId: issuedClientId,
      planUsageEnabled,
      emailPresent: Boolean(email),
    });

    return { account: record, planUsageEnabled };
  }

  async ensureValidAccessToken(
    clientId?: string,
    forceRefresh = false,
  ): Promise<{
    accessToken: string;
    account: StoredChatGPTAccount;
  }> {
    const account = clientId ? await this.store.getAccount(clientId) : await this.store.getActiveAccount();
    if (!account) {
      throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, '尚未登录 ChatGPT 账号，请先在扩展中完成登录。');
    }
    if (!account.signedIn) {
      throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, '当前 ChatGPT 账号已退出登录，请重新授权。');
    }
    if (!account.planUsageEnabled) {
      throw new SiwcError(
        SIWC_ERROR_CODES.scopeNotAuthorized,
        403,
        '当前账号尚未开启 ChatGPT 套餐额度权限，请在扩展中重新授权并同意权限。',
      );
    }

    const needsRefresh =
      forceRefresh || !account.accessToken || !account.expiresAt || Date.now() >= account.expiresAt - REFRESH_LEEWAY_MS;

    if (!needsRefresh && account.accessToken) {
      return { accessToken: account.accessToken, account };
    }

    let pending = this.refreshInFlight.get(account.clientId);
    if (!pending) {
      pending = this.performRefresh(account.clientId).finally(() => {
        this.refreshInFlight.delete(account.clientId);
      });
      this.refreshInFlight.set(account.clientId, pending);
    }

    const accessToken = await pending;
    const updated = await this.store.getAccount(account.clientId);
    if (!updated?.signedIn || updated.accessToken !== accessToken) {
      throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, '账号登录状态已变更，请重新发起请求。');
    }
    return { accessToken, account: updated };
  }

  private async performRefresh(clientId: string): Promise<string> {
    const current = await this.store.getAccount(clientId);
    if (!current || !current.refreshToken) {
      if (current) await this.store.clearAccountTokens(clientId, current);
      throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, '缺少有效的 refresh_token，请重新登录 ChatGPT。');
    }

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: current.clientId,
      refresh_token: current.refreshToken,
      resource: SIWC_RESOURCE,
    });

    const response = await this.fetchImpl(SIWC_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const parsedError = oauthErrorSchema.safeParse(body);
      const errCode = parsedError.success ? (parsedError.data.error ?? 'refresh_failed') : 'refresh_failed';
      if (TERMINAL_REFRESH_ERRORS.has(errCode) || response.status === 400 || response.status === 401) {
        this.logger.warn('Terminal refresh token error, clearing local credentials', { clientId, errCode });
        await this.store.clearAccountTokens(clientId, current);
        throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, 'ChatGPT 登录凭证已失效，请重新登录。');
      }
      throw new SiwcError(
        errCode,
        response.status >= 500 ? 503 : response.status,
        '刷新 ChatGPT 登录凭证失败，请稍后重试。',
      );
    }

    const parsed = tokenResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new SiwcError('invalid_refresh_response', 502, '刷新接口返回格式无效。');
    }

    const now = Date.now();
    const scopes = parsed.data.scope
      ? parsed.data.scope
          .split(/\s+/)
          .map((item) => item.trim())
          .filter(Boolean)
      : current.scopes;
    const updated: StoredChatGPTAccount = {
      ...current,
      idToken: parsed.data.id_token ?? current.idToken,
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token ?? current.refreshToken,
      tokenType: parsed.data.token_type,
      expiresIn: parsed.data.expires_in,
      expiresAt: now + parsed.data.expires_in * 1000,
      earliestRefreshAt: parsed.data.earliest_refresh_at ?? current.earliestRefreshAt ?? null,
      scopes,
      planUsageEnabled: scopes.includes(SIWC_PLAN_USAGE_SCOPE),
      signedIn: true,
      savedAt: new Date(now).toISOString(),
    };

    if (!(await this.store.saveRefreshedAccount(current, updated))) {
      throw new SiwcError(SIWC_ERROR_CODES.authRequired, 401, '账号已退出、删除或重新授权，请重新发起请求。');
    }
    this.logger.debug('Refreshed ChatGPT OAuth access token', { clientId });
    return updated.accessToken!;
  }

  async signOutAccount(clientId: string): Promise<{ revokedRemotely: boolean }> {
    const account = await this.store.getAccount(clientId);
    if (!account) {
      throw new SiwcError('account_not_found', 404, '未找到指定的 ChatGPT 账号。');
    }

    let revokedRemotely = false;
    if (account.refreshToken) {
      revokedRemotely = await this.revokeRefreshToken(account.clientId, account.refreshToken);
    }
    await this.store.clearAccountTokens(clientId);
    this.logger.info('Signed out ChatGPT account', { clientId, revokedRemotely });
    return { revokedRemotely };
  }

  async deleteAccount(clientId: string): Promise<{ deleted: boolean; revokedRemotely: boolean }> {
    const account = await this.store.getAccount(clientId);
    if (!account) {
      throw new SiwcError('account_not_found', 404, '未找到指定的 ChatGPT 账号。');
    }
    let revokedRemotely = false;
    if (account.refreshToken) {
      revokedRemotely = await this.revokeRefreshToken(account.clientId, account.refreshToken);
    }
    const deleted = await this.store.deleteAccount(clientId);
    this.logger.info('Deleted ChatGPT account registration', { clientId, deleted, revokedRemotely });
    return { deleted, revokedRemotely };
  }

  private async revokeRefreshToken(clientId: string, refreshToken: string): Promise<boolean> {
    let revocationEndpoint: string | undefined;
    try {
      const discovery = await this.getDiscovery();
      revocationEndpoint = discovery.revocation_endpoint;
    } catch {
      return false;
    }
    if (!revocationEndpoint) return false;

    const form = new URLSearchParams({
      token: refreshToken,
      token_type_hint: 'refresh_token',
      client_id: clientId,
    }).toString();

    for (let attempt = 0; attempt <= REVOCATION_RETRY_DELAYS_MS.length; attempt++) {
      try {
        const response = await this.fetchImpl(revocationEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form,
          signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
        });
        if (response.status === 200) return true;
        if (response.status < 500) return false;
      } catch {
        // Retry boundedly on transient network failures.
      }
      const delayMs = REVOCATION_RETRY_DELAYS_MS[attempt];
      if (delayMs !== undefined) {
        await sleep(delayMs);
      }
    }
    return false;
  }

  async listAccountModels(clientId?: string): Promise<ChatGPTModelsData> {
    let { accessToken, account } = await this.ensureValidAccessToken(clientId, false);
    let response = await this.fetchImpl(`${SIWC_RESOURCE}/models`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    });

    if (response.status === 401) {
      ({ accessToken, account } = await this.ensureValidAccessToken(account.clientId, true));
      response = await this.fetchImpl(`${SIWC_RESOURCE}/models`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new SiwcError(
        response.status === 401 ? SIWC_ERROR_CODES.invalidUser : 'list_models_failed',
        response.status,
        `获取 ChatGPT 可用模型失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 120)}` : ''}`,
      );
    }

    const parsed = siwcModelsResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new SiwcError('invalid_models_response', 502, 'ChatGPT 模型目录返回格式无效。');
    }

    const items: ChatGPTModelItem[] = [];
    if (parsed.data.models) {
      for (const model of parsed.data.models) {
        if (model.visibility && model.visibility !== 'list') continue;
        items.push({
          slug: model.slug,
          displayName: model.display_name ?? model.slug,
          contextLength: this.catalog.findOpenAIModelContextLength(model.slug),
        });
      }
    } else if (parsed.data.data) {
      for (const model of parsed.data.data) {
        items.push({
          slug: model.id,
          displayName: model.id,
          contextLength: this.catalog.findOpenAIModelContextLength(model.id),
        });
      }
    }

    return {
      models: items,
      accountClientId: account.clientId,
      accountEmail: account.email,
    };
  }
}
