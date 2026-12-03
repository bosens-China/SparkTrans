import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIWC_DYNAMIC_CLIENT_ID, SIWC_RESOURCE, SiwcAuthService, SiwcError } from '../src/auth/siwc';
import { CatalogService } from '../src/catalog/service';
import { createLogger } from '../src/logger';
import { CredentialStore } from '../src/store/credentials';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-siwc-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('SiwcAuthService', () => {
  it('runs dynamic registration OAuth with PKCE, validates nonce & scopes, and persists credentials', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const catalog = new CatalogService();
    const logger = createLogger({ level: 'error' });

    let capturedTokenBody = '';
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth/token')) {
        capturedTokenBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            access_token: 'at_123',
            refresh_token: 'rt_123',
            id_token: 'idt_123',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    let issuedNonce = '';
    const auth = new SiwcAuthService({
      store,
      catalog,
      logger,
      port: 17455,
      fetchImpl: fetchMock,
      idTokenVerifier: async (_idToken, audience) => {
        expect(audience).toBe('oaiapp_issued_1');
        return {
          sub: 'sub_user_1',
          email: 'alice@example.com',
          nonce: issuedNonce,
        };
      },
    });

    const start = await auth.startAuthorization({ label: 'Alice ChatGPT' });
    const authUrl = new URL(start.authorizeUrl);
    expect(authUrl.searchParams.get('client_id')).toBe(SIWC_DYNAMIC_CLIENT_ID);
    expect(authUrl.searchParams.get('agent_name_hint')).toBe('SparkTrans');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:17455/auth/callback');
    expect(authUrl.searchParams.get('resource')).toBe(SIWC_RESOURCE);
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    issuedNonce = authUrl.searchParams.get('nonce') ?? '';
    const codeChallenge = authUrl.searchParams.get('code_challenge') ?? '';

    const callbackResult = await auth.handleCallback(
      new URLSearchParams({
        code: 'auth_code_xyz',
        state: start.state,
        client_id: 'oaiapp_issued_1',
      }),
    );

    expect(callbackResult.planUsageEnabled).toBe(true);
    expect(callbackResult.account.clientId).toBe('oaiapp_issued_1');
    expect(callbackResult.account.email).toBe('alice@example.com');

    const tokenForm = new URLSearchParams(capturedTokenBody);
    expect(tokenForm.get('grant_type')).toBe('authorization_code');
    expect(tokenForm.get('client_id')).toBe('oaiapp_issued_1');
    const verifier = tokenForm.get('code_verifier') ?? '';
    const derivedChallenge = createHash('sha256').update(verifier).digest('base64url');
    expect(derivedChallenge).toBe(codeChallenge);

    // Returning authorization reuses issued client_id, omits agent_name_hint, and sends id_token_hint
    const returning = await auth.startAuthorization({ clientId: 'oaiapp_issued_1' });
    const returningUrl = new URL(returning.authorizeUrl);
    expect(returningUrl.searchParams.get('client_id')).toBe('oaiapp_issued_1');
    expect(returningUrl.searchParams.get('agent_name_hint')).toBeNull();
    expect(returningUrl.searchParams.get('id_token_hint')).toBe('idt_123');
    expect(returningUrl.searchParams.get('login_hint')).toBe('alice@example.com');
  });

  it('rejects access_denied and client_id mismatch without overwriting existing registration', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const hostId = await store.getHostId();
    await store.upsertAccount({
      clientId: 'oaiapp_existing',
      email: 'bob@example.com',
      issuer: 'https://auth.openai.com',
      subject: 'sub_bob',
      label: 'Bob',
      extAgentHostId: hostId,
      idToken: 'idt_bob',
      accessToken: 'at_bob',
      refreshToken: 'rt_bob',
      tokenType: 'Bearer',
      expiresIn: 3600,
      expiresAt: Date.now() + 3600_000,
      earliestRefreshAt: null,
      scopes: ['openid', 'chatgpt.tokens.use.direct'],
      planUsageEnabled: true,
      signedIn: true,
      savedAt: new Date().toISOString(),
    });

    const fetchMock = vi.fn<typeof fetch>();
    const auth = new SiwcAuthService({
      store,
      catalog: new CatalogService(),
      logger: createLogger({ level: 'error' }),
      port: 17455,
      fetchImpl: fetchMock,
    });

    const deniedStart = await auth.startAuthorization();
    await expect(
      auth.handleCallback(new URLSearchParams({ error: 'access_denied', state: deniedStart.state })),
    ).rejects.toThrowError(SiwcError);
    expect(fetchMock).not.toHaveBeenCalled();

    const mismatchStart = await auth.startAuthorization({ clientId: 'oaiapp_existing' });
    await expect(
      auth.handleCallback(
        new URLSearchParams({
          code: 'code_1',
          state: mismatchStart.state,
          client_id: 'oaiapp_other',
        }),
      ),
    ).rejects.toMatchObject({ code: 'client_id_mismatch' });
  });

  it('serializes concurrent token refreshes and clears tokens on terminal refresh errors', async () => {
    const dir = await makeTempDir();
    const store = new CredentialStore(dir);
    const hostId = await store.getHostId();
    await store.upsertAccount({
      clientId: 'oaiapp_refresh',
      email: 'user@example.com',
      issuer: 'https://auth.openai.com',
      subject: 'sub_1',
      label: 'User',
      extAgentHostId: hostId,
      idToken: 'idt_1',
      accessToken: 'expired_at',
      refreshToken: 'rt_1',
      tokenType: 'Bearer',
      expiresIn: 3600,
      expiresAt: Date.now() - 1000,
      earliestRefreshAt: null,
      scopes: ['openid', 'chatgpt.tokens.use.direct'],
      planUsageEnabled: true,
      signedIn: true,
      savedAt: new Date().toISOString(),
    });

    let refreshCount = 0;
    let failRefresh = false;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            jwks_uri: 'https://auth.openai.com/jwks.json',
            revocation_endpoint: 'https://auth.openai.com/oauth/revoke',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/oauth/revoke')) {
        return new Response(null, { status: 200 });
      }
      if (url.includes('/oauth/token')) {
        refreshCount++;
        await new Promise((r) => setTimeout(r, 20));
        if (failRefresh) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            access_token: 'at_new',
            refresh_token: 'rt_new',
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'openid chatgpt.tokens.use.direct',
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const auth = new SiwcAuthService({
      store,
      catalog: new CatalogService(),
      logger: createLogger({ level: 'error' }),
      port: 17455,
      fetchImpl: fetchMock,
    });

    const [r1, r2] = await Promise.all([
      auth.ensureValidAccessToken('oaiapp_refresh'),
      auth.ensureValidAccessToken('oaiapp_refresh'),
    ]);
    expect(refreshCount).toBe(1);
    expect(r1.accessToken).toBe('at_new');
    expect(r2.accessToken).toBe('at_new');

    failRefresh = true;
    await expect(auth.ensureValidAccessToken('oaiapp_refresh', true)).rejects.toMatchObject({
      code: 'auth_required',
    });
    const afterFailure = await store.getAccount('oaiapp_refresh');
    expect(afterFailure?.signedIn).toBe(false);
    expect(afterFailure?.clientId).toBe('oaiapp_refresh');

    // Re-seed token and test remote revocation on signOut
    await store.upsertAccount({
      ...afterFailure!,
      accessToken: 'at_2',
      refreshToken: 'rt_2',
      signedIn: true,
      planUsageEnabled: true,
    });
    let finishRefresh!: (response: Response) => void;
    const lateResponse = new Promise<Response>((resolve) => {
      finishRefresh = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    fetchMock.mockImplementationOnce(async () => {
      markStarted();
      return lateResponse;
    });
    const refresh = auth.ensureValidAccessToken('oaiapp_refresh', true);
    await started;
    const signoutResult = await auth.signOutAccount('oaiapp_refresh');
    finishRefresh(Response.json({ access_token: 'late-access', refresh_token: 'late-refresh' }));
    await expect(refresh).rejects.toMatchObject({ code: 'auth_required' });
    expect(signoutResult.revokedRemotely).toBe(true);
    const afterSignout = await store.getAccount('oaiapp_refresh');
    expect(afterSignout?.signedIn).toBe(false);
  });
});
