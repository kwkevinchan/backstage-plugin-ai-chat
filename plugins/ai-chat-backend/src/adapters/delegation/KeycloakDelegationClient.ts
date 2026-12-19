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

import type { DiscoveryService } from '@backstage/backend-plugin-api';
import {
  DelegationTokenError,
  type BackstageUserTokenClient,
  type BackstageUserTokenResult,
  type DelegationOAuthClient,
  type DelegationTokenClient,
  type DelegationTokenResult,
} from '../../application/ports';

const GRANT_TYPE_TOKEN_EXCHANGE =
  'urn:ietf:params:oauth:grant-type:token-exchange';
const TOKEN_TYPE_ACCESS = 'urn:ietf:params:oauth:token-type:access_token';
const TOKEN_TYPE_REFRESH = 'urn:ietf:params:oauth:token-type:refresh_token';

const KNOWN_PERMANENT_OAUTH_ERRORS = new Set([
  'invalid_grant',
  'invalid_token',
  'access_denied',
]);

export type KeycloakDelegationClientOptions = {
  tokenUrl: string;
  revocationUrl: string;
  clientId: string;
  clientSecret: string;
  audience: string;
  timeoutMs: number;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
};

/**
 * OAuth 2.0 Standard Token Exchange V2, refresh-token renewal, and RFC 7009
 * revocation client against Keycloak. Error messages never include tokens or
 * raw upstream response bodies.
 */
export class KeycloakDelegationTokenClient implements DelegationTokenClient {
  readonly defaultClientId: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => Date;

  constructor(private readonly options: KeycloakDelegationClientOptions) {
    this.defaultClientId = options.clientId;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
  }

  async exchangeFromSubject(input: {
    subjectToken: string;
    client?: DelegationOAuthClient;
    scopes?: readonly string[];
    signal?: AbortSignal;
  }): Promise<DelegationTokenResult> {
    const client = input.client ?? {
      clientId: this.options.clientId,
      clientSecret: this.options.clientSecret,
      audience: this.options.audience,
    };
    const body = new URLSearchParams({
      grant_type: GRANT_TYPE_TOKEN_EXCHANGE,
      subject_token: input.subjectToken,
      subject_token_type: TOKEN_TYPE_ACCESS,
      requested_token_type: TOKEN_TYPE_REFRESH,
      audience: client.audience,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    });
    if (input.scopes && input.scopes.length > 0) {
      body.set('scope', input.scopes.join(' '));
    }
    return this.postTokenEndpoint(body, input.signal);
  }

  async refresh(input: {
    refreshToken: string;
    client?: DelegationOAuthClient;
    signal?: AbortSignal;
  }): Promise<DelegationTokenResult> {
    const client = input.client ?? {
      clientId: this.options.clientId,
      clientSecret: this.options.clientSecret,
      audience: this.options.audience,
    };
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: input.refreshToken,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    });
    return this.postTokenEndpoint(body, input.signal);
  }

  async revoke(input: {
    refreshToken: string;
    client?: DelegationOAuthClient;
    signal?: AbortSignal;
  }): Promise<void> {
    const client = input.client ?? {
      clientId: this.options.clientId,
      clientSecret: this.options.clientSecret,
      audience: this.options.audience,
    };
    const body = new URLSearchParams({
      token: input.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: client.clientId,
      client_secret: client.clientSecret,
    });
    const response = await this.sendForm(
      this.options.revocationUrl,
      body,
      input.signal,
    );
    if (!response.ok) {
      throw await classifyTokenFailure(response, 'revocation');
    }
  }

  private async postTokenEndpoint(
    body: URLSearchParams,
    signal?: AbortSignal,
  ): Promise<DelegationTokenResult> {
    const response = await this.sendForm(this.options.tokenUrl, body, signal);
    if (!response.ok) {
      throw await classifyTokenFailure(response, 'token request');
    }
    let parsed: {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    };
    try {
      parsed = (await response.json()) as {
        access_token?: unknown;
        refresh_token?: unknown;
        expires_in?: unknown;
      };
    } catch {
      throw new DelegationTokenError(
        'Delegation token endpoint returned non-JSON body',
        {
          code: 'malformed_response',
          status: response.status,
          permanent: false,
        },
      );
    }
    if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new DelegationTokenError(
        'Delegation token endpoint did not return access_token',
        {
          code: 'malformed_response',
          status: response.status,
          permanent: false,
        },
      );
    }
    const refreshToken =
      typeof parsed.refresh_token === 'string' && parsed.refresh_token
        ? parsed.refresh_token
        : undefined;
    const accessClaims = decodeJwtClaims(parsed.access_token);
    const refreshClaims = refreshToken
      ? decodeJwtClaims(refreshToken)
      : undefined;
    const sid =
      (typeof accessClaims?.sid === 'string' && accessClaims.sid) ||
      (typeof refreshClaims?.sid === 'string' && refreshClaims.sid) ||
      undefined;
    const accessExpiresAt = resolveExpiry(
      accessClaims?.exp,
      typeof parsed.expires_in === 'number' ? parsed.expires_in : undefined,
      this.now(),
    );
    return {
      accessToken: parsed.access_token,
      ...(refreshToken ? { refreshToken } : {}),
      ...(accessExpiresAt ? { accessExpiresAt } : {}),
      ...(sid ? { sid } : {}),
    };
  }

  private async sendForm(
    url: string,
    body: URLSearchParams,
    signal?: AbortSignal,
  ): Promise<Response> {
    const composed = combineSignal(signal, this.options.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: composed,
      });
    } catch {
      throw new DelegationTokenError(
        'Delegation token endpoint request failed',
        { code: 'network_error', permanent: false },
      );
    }
  }
}

export type KeycloakBearerBackstageClientOptions = {
  discovery: Pick<DiscoveryService, 'getBaseUrl'>;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
};

/**
 * Calls Backstage's internal `GET /api/auth/keycloak-bearer/refresh` endpoint
 * with a Keycloak access token to obtain a real Backstage user token.
 */
export class KeycloakBearerBackstageClient implements BackstageUserTokenClient {
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => Date;

  constructor(private readonly options: KeycloakBearerBackstageClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
  }

  async exchangeForBackstageUserToken(input: {
    keycloakAccessToken: string;
    signal?: AbortSignal;
  }): Promise<BackstageUserTokenResult> {
    const authBaseUrl = (
      await this.options.discovery.getBaseUrl('auth')
    ).replace(/\/+$/, '');
    const url = `${authBaseUrl}/keycloak-bearer/refresh`;
    const composed = combineSignal(input.signal, this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${input.keycloakAccessToken}`,
          Accept: 'application/json',
        },
        signal: composed,
      });
    } catch {
      throw new DelegationTokenError(
        'Backstage keycloak-bearer refresh request failed',
        { code: 'network_error', permanent: false },
      );
    }
    if (!response.ok) {
      const permanent = response.status === 401 || response.status === 403;
      throw new DelegationTokenError(
        `Backstage keycloak-bearer refresh returned HTTP ${response.status}`,
        {
          code: permanent ? 'unauthorized' : 'http_error',
          status: response.status,
          permanent,
        },
      );
    }
    let parsed: {
      backstageIdentity?: {
        token?: unknown;
        expiresInSeconds?: unknown;
        identity?: { userEntityRef?: unknown };
      };
    };
    try {
      parsed = (await response.json()) as typeof parsed;
    } catch {
      throw new DelegationTokenError(
        'Backstage keycloak-bearer refresh returned non-JSON body',
        {
          code: 'malformed_response',
          status: response.status,
          permanent: false,
        },
      );
    }
    const token = parsed.backstageIdentity?.token;
    if (typeof token !== 'string' || !token) {
      throw new DelegationTokenError(
        'Backstage keycloak-bearer refresh did not return a token',
        {
          code: 'malformed_response',
          status: response.status,
          permanent: false,
        },
      );
    }
    const claims = decodeJwtClaims(token);
    const expiresInSeconds =
      typeof parsed.backstageIdentity?.expiresInSeconds === 'number'
        ? parsed.backstageIdentity.expiresInSeconds
        : undefined;
    const expiresAt = resolveExpiry(claims?.exp, expiresInSeconds, this.now());
    if (!expiresAt) {
      throw new DelegationTokenError(
        'Backstage user token expiry could not be determined',
        {
          code: 'malformed_response',
          status: response.status,
          permanent: false,
        },
      );
    }
    const userEntityRef =
      typeof parsed.backstageIdentity?.identity?.userEntityRef === 'string'
        ? parsed.backstageIdentity.identity.userEntityRef
        : undefined;
    return {
      token,
      ...(userEntityRef ? { userEntityRef } : {}),
      expiresAt,
    };
  }
}

/**
 * Decodes the unverified JSON payload of a JWT to read non-secret `sid` and
 * `exp` claims for session tracking and cache TTL bounds. Returns `undefined`
 * for opaque (non-JWT) tokens.
 */
export function decodeJwtClaims(
  token: string,
): Record<string, unknown> | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return undefined;
  }
  try {
    const raw = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function resolveExpiry(
  jwtExp: unknown,
  expiresInSeconds: number | undefined,
  now: Date,
): Date | undefined {
  const fromJwt =
    typeof jwtExp === 'number' && Number.isFinite(jwtExp) && jwtExp > 0
      ? jwtExp * 1000
      : undefined;
  const fromExpiresIn =
    expiresInSeconds !== undefined &&
    Number.isFinite(expiresInSeconds) &&
    expiresInSeconds > 0
      ? now.getTime() + expiresInSeconds * 1000
      : undefined;
  if (fromJwt !== undefined && fromExpiresIn !== undefined) {
    return new Date(Math.min(fromJwt, fromExpiresIn));
  }
  if (fromJwt !== undefined) return new Date(fromJwt);
  if (fromExpiresIn !== undefined) return new Date(fromExpiresIn);
  return undefined;
}

async function classifyTokenFailure(
  response: Response,
  label: string,
): Promise<DelegationTokenError> {
  let oauthError: string | undefined;
  try {
    const parsed = (await response.json()) as { error?: unknown };
    if (
      typeof parsed.error === 'string' &&
      /^[a-z0-9_.-]{1,64}$/i.test(parsed.error)
    ) {
      oauthError = parsed.error;
    }
  } catch {
    // Response body is intentionally ignored if not valid JSON.
  }
  if (
    response.status === 401 ||
    oauthError === 'invalid_client' ||
    oauthError === 'unauthorized_client'
  ) {
    return new DelegationTokenError(
      `Delegation ${label} rejected client credentials (HTTP ${response.status})`,
      {
        code: 'client_config_error',
        status: response.status,
        permanent: false,
      },
    );
  }
  if (oauthError === 'invalid_grant') {
    return new DelegationTokenError(
      `Delegation ${label} rejected with invalid_grant (HTTP ${response.status})`,
      { code: 'invalid_grant', status: response.status, permanent: true },
    );
  }
  if (response.status === 403) {
    return new DelegationTokenError(
      `Delegation ${label} unauthorized (HTTP ${response.status})`,
      { code: 'unauthorized', status: response.status, permanent: true },
    );
  }
  if (
    response.status === 400 &&
    oauthError &&
    KNOWN_PERMANENT_OAUTH_ERRORS.has(oauthError)
  ) {
    return new DelegationTokenError(
      `Delegation ${label} rejected with ${oauthError} (HTTP ${response.status})`,
      { code: 'invalid_grant', status: response.status, permanent: true },
    );
  }
  return new DelegationTokenError(
    `Delegation ${label} failed with HTTP ${response.status}`,
    {
      code: 'http_error',
      status: response.status,
      permanent:
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429,
    },
  );
}

function combineSignal(
  caller: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return caller ? AbortSignal.any([caller, timeout]) : timeout;
}
