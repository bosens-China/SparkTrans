import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { SIWC_DISCOVERY_URL, SIWC_ISSUER, SiwcError, TOKEN_REQUEST_TIMEOUT_MS } from './siwc-shared';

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

export class OidcClient {
  private discoveryCache: OidcDiscoveryMetadata | null = null;
  private jwksCache: { uri: string; jwks: ReturnType<typeof createRemoteJWKSet> } | null = null;
  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly customIdTokenVerifier?: IdTokenVerifier,
  ) {}

  async getDiscovery(): Promise<OidcDiscoveryMetadata> {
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

  async verifyIdToken(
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
}
