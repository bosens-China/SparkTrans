import { z } from 'zod';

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

export const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string().default('Bearer'),
  expires_in: z.number().nonnegative().default(3600),
  scope: z.string().default(''),
  earliest_refresh_at: z.number().nonnegative().optional(),
});

export const oauthErrorSchema = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
  detail: z.string().optional(),
});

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

export const TOKEN_REQUEST_TIMEOUT_MS = 20_000;
