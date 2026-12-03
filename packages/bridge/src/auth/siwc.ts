import { createHash, randomBytes } from 'node:crypto';
import {
  BRIDGE_DEFAULTS,
  type ChatGPTModelsData,
  type ChatGPTStartAuthData,
  type ChatGPTStartAuthInput,
} from '@sparktrans/shared';
import { OidcClient, type IdTokenVerifier } from './oidc';
import { TokenManagement } from './token-management';
import { listAccountModels } from './models';
import {
  SIWC_ISSUER,
  SIWC_AUTHORIZE_URL,
  SIWC_TOKEN_URL,
  SIWC_RESOURCE,
  SIWC_DYNAMIC_CLIENT_ID,
  SIWC_PLAN_USAGE_SCOPE,
  SIWC_REQUESTED_SCOPES,
  SiwcError,
  TOKEN_REQUEST_TIMEOUT_MS,
  tokenResponseSchema,
  oauthErrorSchema,
} from './siwc-shared';
export {
  SIWC_ISSUER,
  SIWC_DISCOVERY_URL,
  SIWC_AUTHORIZE_URL,
  SIWC_TOKEN_URL,
  SIWC_RESOURCE,
  SIWC_DYNAMIC_CLIENT_ID,
  SIWC_PLAN_USAGE_SCOPE,
  SIWC_REQUESTED_SCOPES,
  SiwcError,
} from './siwc-shared';
export type { IdTokenVerifier, VerifiedIdTokenClaims } from './oidc';
import type { CatalogService } from '../catalog/service';
import type { Logger } from '../logger';
import type { CredentialStore, StoredChatGPTAccount } from '../store/credentials';

const PENDING_AUTH_TTL_MS = 10 * 60 * 1000;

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

function randomBase64Url(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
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
  private readonly pendingAttempts = new Map<string, PendingAuthAttempt>();
  private readonly oidc: OidcClient;
  private readonly tokens: TokenManagement;

  constructor(options: SiwcAuthServiceOptions) {
    this.store = options.store;
    this.catalog = options.catalog;
    this.logger = options.logger;
    this.port = options.port;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.oidc = new OidcClient(this.fetchImpl, options.idTokenVerifier);
    this.tokens = new TokenManagement(this.store, this.fetchImpl, this.logger, this.oidc);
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

    const claims = await this.oidc.verifyIdToken(parsedTokens.data.id_token, issuedClientId, attempt.nonce);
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

  async signOutAccount(clientId: string): Promise<{ revokedRemotely: boolean }> {
    const account = await this.store.getAccount(clientId);
    if (!account) {
      throw new SiwcError('account_not_found', 404, '未找到指定的 ChatGPT 账号。');
    }

    let revokedRemotely = false;
    if (account.refreshToken) {
      revokedRemotely = await this.tokens.revokeRefreshToken(account.clientId, account.refreshToken);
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
      revokedRemotely = await this.tokens.revokeRefreshToken(account.clientId, account.refreshToken);
    }
    const deleted = await this.store.deleteAccount(clientId);
    this.logger.info('Deleted ChatGPT account registration', { clientId, deleted, revokedRemotely });
    return { deleted, revokedRemotely };
  }

  ensureValidAccessToken(clientId?: string, forceRefresh = false) {
    return this.tokens.ensureValidAccessToken(clientId, forceRefresh);
  }

  listAccountModels(clientId?: string): Promise<ChatGPTModelsData> {
    return listAccountModels(clientId, this, this.fetchImpl, this.catalog);
  }
}
