/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Default number of seconds before token expiry to proactively refresh an
 * OAuth 2.0 `client_credentials` access token.
 *
 * @public
 */
export const DEFAULT_OAUTH2_REFRESH_SKEW_SECONDS = 60;

/**
 * Default timeout in milliseconds for one OAuth 2.0 token endpoint request.
 *
 * @public
 */
export const DEFAULT_OAUTH2_TOKEN_TIMEOUT_MS = 10_000;

/**
 * Placeholder API key passed to third-party provider SDKs that require a
 * non-empty `apiKey` string even when authentication is injected by an
 * OAuth 2.0 `fetch` wrapper. Stripped before requests leave the process.
 *
 * @public
 */
export const OAUTH2_PLACEHOLDER_API_KEY = 'oauth2-client-credentials';

/**
 * OAuth 2.0 `client_credentials` authentication configuration shared by LLM
 * and embedding providers across `ai-chat-backend` and its backend modules.
 *
 * @public
 */
export interface OAuth2ClientCredentialsAuthConfig {
  type: 'oauth2-client-credentials';
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  audience?: string;
  refreshSkewSeconds?: number;
}

/**
 * Authentication configuration accepted by LLM and embedding providers.
 *
 * @public
 */
export type ProviderAuthConfig = OAuth2ClientCredentialsAuthConfig;

/**
 * Provides Bearer access tokens for an upstream model or embedding endpoint.
 *
 * @public
 */
export interface BearerTokenProvider {
  readonly supportsRefresh: boolean;
  /** Returns a Bearer token without the `Bearer ` prefix. */
  getToken(): Promise<string>;
  /**
   * Clears the cached token when it matches `failedToken` (or unconditionally
   * when `failedToken` is omitted).
   */
  invalidate(failedToken?: string): void;
}

/**
 * Options for {@link OAuth2ClientCredentialsTokenProvider} and
 * {@link createOAuth2ClientCredentialsFetch}.
 *
 * @public
 */
export interface OAuth2ClientCredentialsOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * Minimal structural subset of Backstage `Config` accepted by
 * {@link readProviderAuthConfig} so `ai-chat-node` does not require a runtime
 * dependency on `@backstage/config`.
 *
 * @public
 */
export interface ConfigLike {
  getOptionalConfig(key: string): ConfigLike | undefined;
  getOptionalString(key: string): string | undefined;
  getOptionalNumber(key: string): number | undefined;
}

type CachedToken = {
  token: string;
  refreshAt: number;
};

const SAFE_OAUTH_ERROR_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const PLACEHOLDER_API_KEY_HEADERS = ['api-key', 'x-api-key', 'x-goog-api-key'];

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseExpiresInSeconds(raw: unknown): number | undefined {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

function readJwtExp(token: string): number | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as { exp?: unknown };
    return typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp
      : undefined;
  } catch {
    return undefined;
  }
}

function isRetryableBody(body: BodyInit | null | undefined): boolean {
  if (body === undefined || body === null) return true;
  if (typeof body === 'string') return true;
  if (body instanceof URLSearchParams) return true;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
  return false;
}

/**
 * In-memory OAuth 2.0 `client_credentials` token provider with single-flight
 * deduplication, proactive refresh before expiry (clamped to half the TTL for
 * short-lived tokens), and sanitized errors that never echo `clientSecret` or
 * access tokens.
 *
 * @public
 */
export class OAuth2ClientCredentialsTokenProvider
  implements BearerTokenProvider
{
  readonly supportsRefresh = true;
  private cached?: CachedToken;
  private inflight?: Promise<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly refreshSkewSeconds: number;

  constructor(
    private readonly config: OAuth2ClientCredentialsAuthConfig,
    options: OAuth2ClientCredentialsOptions = {},
  ) {
    if (!isHttpUrl(config.tokenUrl)) {
      throw new Error(
        'OAuth2 client_credentials tokenUrl must be an http:// or https:// URL',
      );
    }
    if (!config.clientId.trim()) {
      throw new Error('OAuth2 client_credentials clientId must not be empty');
    }
    if (!config.clientSecret.trim()) {
      throw new Error(
        'OAuth2 client_credentials clientSecret must not be empty',
      );
    }
    const skew =
      config.refreshSkewSeconds ?? DEFAULT_OAUTH2_REFRESH_SKEW_SECONDS;
    if (!Number.isInteger(skew) || skew < 0) {
      throw new Error(
        'OAuth2 client_credentials refreshSkewSeconds must be a non-negative integer',
      );
    }
    this.refreshSkewSeconds = skew;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_OAUTH2_TOKEN_TIMEOUT_MS;
  }

  async getToken(): Promise<string> {
    if (this.cached && this.now() < this.cached.refreshAt) {
      return this.cached.token;
    }
    if (this.inflight) {
      return this.inflight;
    }
    const pending = this.fetchAndCache().finally(() => {
      if (this.inflight === pending) {
        this.inflight = undefined;
      }
    });
    this.inflight = pending;
    return pending;
  }

  invalidate(failedToken?: string): void {
    if (!this.cached) return;
    if (failedToken === undefined || this.cached.token === failedToken) {
      this.cached = undefined;
    }
  }

  private async fetchAndCache(): Promise<string> {
    const startedAt = this.now();
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
    });
    if (this.config.scope) {
      form.set('scope', this.config.scope);
    }
    if (this.config.audience) {
      form.set('audience', this.config.audience);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.config.tokenUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error(
        'OAuth2 client_credentials token request failed: network error or timeout',
      );
    }

    if (!response.ok) {
      // Read only the short OAuth error code, never error_description or raw body.
      let code: string | undefined;
      try {
        const parsed = (await response.json()) as { error?: unknown } | null;
        if (
          parsed &&
          typeof parsed === 'object' &&
          typeof parsed.error === 'string' &&
          SAFE_OAUTH_ERROR_RE.test(parsed.error)
        ) {
          code = parsed.error;
        }
      } catch {
        code = undefined;
      }
      throw new Error(
        `OAuth2 client_credentials token request failed (HTTP ${
          response.status
        }${code ? `: ${code}` : ''})`,
      );
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new Error(
        'OAuth2 client_credentials token response was not valid JSON',
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(
        'OAuth2 client_credentials token response was not a JSON object',
      );
    }

    const record = parsed as Record<string, unknown>;
    const accessToken =
      typeof record.access_token === 'string' ? record.access_token.trim() : '';
    if (!accessToken) {
      throw new Error(
        'OAuth2 client_credentials token response missing access_token',
      );
    }

    let ttlSeconds = parseExpiresInSeconds(record.expires_in);
    if (ttlSeconds === undefined) {
      const jwtExp = readJwtExp(accessToken);
      if (jwtExp !== undefined) {
        const remaining = jwtExp - Math.floor(startedAt / 1000);
        if (remaining > 0) ttlSeconds = remaining;
      }
    }

    if (ttlSeconds !== undefined) {
      const ttlMs = ttlSeconds * 1000;
      const configuredSkewMs = this.refreshSkewSeconds * 1000;
      // Clamp skew to half of the TTL so short-lived tokens remain cached.
      const effectiveSkewMs = Math.min(configuredSkewMs, Math.floor(ttlMs / 2));
      const refreshAt = startedAt + ttlMs - effectiveSkewMs;
      this.cached =
        refreshAt > startedAt ? { token: accessToken, refreshAt } : undefined;
    } else {
      this.cached = undefined;
    }

    return accessToken;
  }
}

/**
 * Wraps a `fetch` implementation so every request carries an
 * `Authorization: Bearer <token>` header from `tokenProvider` and retries once
 * after invalidating the cache when the upstream returns HTTP 401.
 *
 * @public
 */
export function createBearerAuthFetch(
  tokenProvider: BearerTokenProvider,
  baseFetch: typeof fetch = fetch,
): typeof fetch {
  const withBearer = (
    input: Parameters<typeof fetch>[0],
    init: Parameters<typeof fetch>[1],
    token: string,
  ): [Parameters<typeof fetch>[0], RequestInit] => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    for (const key of PLACEHOLDER_API_KEY_HEADERS) {
      if (headers.get(key) === OAUTH2_PLACEHOLDER_API_KEY) {
        headers.delete(key);
      }
    }
    headers.set('authorization', `Bearer ${token}`);
    return [input, { ...init, headers }];
  };

  return (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ): Promise<Response> => {
    const token = await tokenProvider.getToken();
    const [reqInput, reqInit] = withBearer(input, init, token);
    const response = await baseFetch(reqInput, reqInit);
    if (
      response.status === 401 &&
      tokenProvider.supportsRefresh &&
      !(input instanceof Request) &&
      isRetryableBody(init?.body)
    ) {
      await response.body?.cancel().catch(() => undefined);
      tokenProvider.invalidate(token);
      const refreshedToken = await tokenProvider.getToken();
      const [retryInput, retryInit] = withBearer(input, init, refreshedToken);
      return baseFetch(retryInput, retryInit);
    }
    return response;
  }) as typeof fetch;
}

/**
 * Creates a `fetch` function authenticated via OAuth 2.0 `client_credentials`
 * with in-memory caching, single-flight deduplication, proactive refresh, and
 * single HTTP 401 cache-invalidation retry.
 *
 * @public
 */
export function createOAuth2ClientCredentialsFetch(
  config: OAuth2ClientCredentialsAuthConfig,
  options: OAuth2ClientCredentialsOptions = {},
): typeof fetch {
  const baseFetch = options.fetchImpl ?? fetch;
  const provider = new OAuth2ClientCredentialsTokenProvider(config, {
    ...options,
    fetchImpl: baseFetch,
  });
  return createBearerAuthFetch(provider, baseFetch);
}

/**
 * Reads and validates `<keyPrefix>.auth` from a Backstage `Config`, enforcing
 * mutual exclusion with `<keyPrefix>.apiKey`. Never echoes secret values in
 * thrown errors.
 *
 * @public
 */
export function readProviderAuthConfig(
  block: ConfigLike,
  keyPrefix: string,
  apiKey?: string,
): ProviderAuthConfig | undefined {
  const authBlock = block.getOptionalConfig('auth');
  if (!authBlock) return undefined;

  if (apiKey !== undefined && apiKey.trim().length > 0) {
    throw new Error(
      `${keyPrefix}: cannot set both apiKey and auth; choose one authentication mode`,
    );
  }

  const type = authBlock.getOptionalString('type')?.trim();
  if (type !== 'oauth2-client-credentials') {
    throw new Error(
      `${keyPrefix}.auth.type must be "oauth2-client-credentials"`,
    );
  }

  const tokenUrl = authBlock.getOptionalString('tokenUrl')?.trim();
  if (!tokenUrl || !isHttpUrl(tokenUrl)) {
    throw new Error(
      `${keyPrefix}.auth.tokenUrl must be an http:// or https:// URL`,
    );
  }

  const clientId = authBlock.getOptionalString('clientId')?.trim();
  if (!clientId) {
    throw new Error(`${keyPrefix}.auth.clientId must be a non-empty string`);
  }

  const clientSecret = authBlock.getOptionalString('clientSecret')?.trim();
  if (!clientSecret) {
    throw new Error(
      `${keyPrefix}.auth.clientSecret must be a non-empty string`,
    );
  }

  const rawScope = authBlock.getOptionalString('scope');
  const scope = rawScope !== undefined ? rawScope.trim() : undefined;
  if (rawScope !== undefined && !scope) {
    throw new Error(
      `${keyPrefix}.auth.scope must be a non-empty string when set`,
    );
  }

  const rawAudience = authBlock.getOptionalString('audience');
  const audience = rawAudience !== undefined ? rawAudience.trim() : undefined;
  if (rawAudience !== undefined && !audience) {
    throw new Error(
      `${keyPrefix}.auth.audience must be a non-empty string when set`,
    );
  }

  const refreshSkewSeconds = authBlock.getOptionalNumber('refreshSkewSeconds');
  if (
    refreshSkewSeconds !== undefined &&
    (!Number.isInteger(refreshSkewSeconds) || refreshSkewSeconds < 0)
  ) {
    throw new Error(
      `${keyPrefix}.auth.refreshSkewSeconds must be a non-negative integer`,
    );
  }

  return {
    type: 'oauth2-client-credentials',
    tokenUrl,
    clientId,
    clientSecret,
    ...(scope !== undefined && { scope }),
    ...(audience !== undefined && { audience }),
    ...(refreshSkewSeconds !== undefined && { refreshSkewSeconds }),
  };
}
