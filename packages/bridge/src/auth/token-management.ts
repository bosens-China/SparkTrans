import { SIWC_ERROR_CODES } from '@sparktrans/shared';
import type { CredentialStore, StoredChatGPTAccount } from '../store/credentials';
import type { Logger } from '../logger';
import type { OidcClient } from './oidc';
import {
  SIWC_RESOURCE,
  SIWC_TOKEN_URL,
  SIWC_PLAN_USAGE_SCOPE,
  SiwcError,
  TOKEN_REQUEST_TIMEOUT_MS,
  tokenResponseSchema,
  oauthErrorSchema,
} from './siwc-shared';

const REFRESH_LEEWAY_MS = 5 * 60 * 1000;
const REVOCATION_RETRY_DELAYS_MS = [250, 750];
const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TokenManagement {
  private readonly refreshInFlight = new Map<string, Promise<string>>();
  constructor(
    private readonly store: CredentialStore,
    private readonly fetchImpl: typeof fetch,
    private readonly logger: Logger,
    private readonly oidc: OidcClient,
  ) {}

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

  async revokeRefreshToken(clientId: string, refreshToken: string): Promise<boolean> {
    let revocationEndpoint: string | undefined;
    try {
      const discovery = await this.oidc.getDiscovery();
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
}
