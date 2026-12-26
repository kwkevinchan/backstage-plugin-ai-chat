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

import type { AgentCard } from '@a2a-js/sdk';
import {
  createOAuth2ClientCredentialsFetch,
  type AiChatTokenExchangeHandle,
  type DnsLookupFn,
  type OAuth2ClientCredentialsAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { A2AOAuthManager } from './A2AOAuthManager';
import { buildAuthHeaders, type A2ARuntimeOptions } from './config';
import { createSafeFetch } from './ssrf';

/**
 * Thrown when an A2A target or agent configured with `auth.type: 'oauth2-user'`
 * requires interactive user authorization (missing token, expired refresh token,
 * or persistent HTTP 401 after refresh retry).
 *
 * @public
 */
export class A2AAuthRequiredError extends Error {
  readonly targetId: string;

  constructor(targetId: string, message?: string) {
    super(
      message ??
        `A2A target "${targetId}" requires personal OAuth authorization. Connect your account and try again.`,
    );
    this.name = 'A2AAuthRequiredError';
    this.targetId = targetId;
  }
}

export type A2AAuthResolveContext = {
  targetId: string;
  options: A2ARuntimeOptions;
  card?: AgentCard;
  userRef?: string;
  idpToken?: string;
  signal?: AbortSignal;
};

export type A2AAuthResolverDeps = {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
  tokenExchange?: AiChatTokenExchangeHandle;
  oauthManager?: A2AOAuthManager;
};

function isRetryableBody(body: BodyInit | null | undefined): boolean {
  if (body === undefined || body === null) return true;
  if (typeof body === 'string') return true;
  if (body instanceof URLSearchParams) return true;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
  return false;
}

function withAuthorizationHeader(
  init: RequestInit | undefined,
  token: string,
): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}

/**
 * Unified authentication resolver shared by both `runtime: a2a` and
 * `a2a:send-message` / `a2a:get-task` / `a2a:cancel-task` Backstage Actions.
 *
 * Supports:
 * 1. `bearer` / `apiKey` (static headers, 100% backward compatible)
 * 2. `oauth2-client-credentials` (M2M via `ai-chat-node` OAuth 2.0 helper)
 * 3. `oauth2-token-exchange` (RFC 8693 via `AiChatTokenExchangeHandle`)
 * 4. `oauth2-user` (per-user OAuth 2.1 + PKCE with reactive 401 single-flight retry, strict Fail-Closed)
 */
export class A2AAuthResolver {
  private readonly baseFetch: typeof fetch;
  private readonly clientCredentialsFetchCache = new Map<
    string,
    typeof fetch
  >();

  constructor(private readonly deps: A2AAuthResolverDeps = {}) {
    this.baseFetch = deps.fetchImpl ?? globalThis.fetch;
  }

  get oauthManager(): A2AOAuthManager | undefined {
    return this.deps.oauthManager;
  }

  /**
   * Builds an SSRF-safe `fetch` for fetching the Agent Card itself.
   * For `oauth2-user` and `oauth2-token-exchange`, Agent Card discovery does
   * not require interactive user tokens (it uses unauthenticated SSRF-safe
   * fetch unless static or client_credentials auth is configured).
   */
  createCardFetch(options: A2ARuntimeOptions): typeof fetch {
    const urlOptions = {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: this.deps.dnsLookup,
    };
    const auth = options.auth;
    if (!auth || auth.type === 'bearer' || auth.type === 'apiKey') {
      return createSafeFetch(this.baseFetch, {
        ...urlOptions,
        authHeaders: buildAuthHeaders(auth),
      });
    }
    if (auth.type === 'oauth2-client-credentials') {
      return this.getClientCredentialsFetch(options, auth);
    }
    return createSafeFetch(this.baseFetch, urlOptions);
  }

  /**
   * Resolves an authenticated, SSRF-safe `fetch` for executing A2A operations
   * (`SendMessage`, `SendStreamingMessage`, `GetTask`, `CancelTask`,
   * `ResubscribeTask`). Enforces strict Fail-Closed semantics for personal
   * modes (`oauth2-token-exchange` and `oauth2-user`).
   */
  async createAuthorizedFetch(
    ctx: A2AAuthResolveContext,
  ): Promise<typeof fetch> {
    const { options, targetId, card, userRef, idpToken, signal } = ctx;
    const urlOptions = {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: this.deps.dnsLookup,
    };
    const auth = options.auth;

    if (!auth || auth.type === 'bearer' || auth.type === 'apiKey') {
      return createSafeFetch(this.baseFetch, {
        ...urlOptions,
        authHeaders: buildAuthHeaders(auth),
      });
    }

    if (auth.type === 'oauth2-client-credentials') {
      return this.getClientCredentialsFetch(options, auth);
    }

    if (auth.type === 'oauth2-token-exchange') {
      if (!this.deps.tokenExchange) {
        throw new Error(
          `A2A target "${targetId}" requires token exchange, which is unavailable`,
        );
      }
      const exchanged = await this.deps.tokenExchange.exchange({
        audience: auth.audience,
        ...(auth.tokenUrl ? { tokenUrl: auth.tokenUrl } : {}),
        ...(auth.clientId ? { clientId: auth.clientId } : {}),
        ...(auth.clientSecret ? { clientSecret: auth.clientSecret } : {}),
        ...(auth.scope ? { scope: auth.scope } : {}),
        ...(idpToken ? { subjectToken: idpToken } : {}),
        ...(options.timeoutSeconds
          ? { timeoutMs: options.timeoutSeconds * 1000 }
          : {}),
        ...(signal ? { signal } : {}),
      });
      return createSafeFetch(this.baseFetch, {
        ...urlOptions,
        authHeaders: { Authorization: `Bearer ${exchanged.accessToken}` },
      });
    }

    // `oauth2-user` — strictly fail-closed, never falls back to static headers.
    const oauthManager = this.deps.oauthManager;
    if (!oauthManager || !userRef) {
      throw new A2AAuthRequiredError(targetId);
    }
    const initialToken = await oauthManager.getAccessToken(
      targetId,
      userRef,
      card,
    );
    if (!initialToken) {
      throw new A2AAuthRequiredError(targetId);
    }

    const safeBase = createSafeFetch(this.baseFetch, urlOptions);
    let currentToken = initialToken;

    return async (input: RequestInfo | URL, init?: RequestInit) => {
      const usedToken = currentToken;
      const firstResponse = await safeBase(
        input,
        withAuthorizationHeader(init, usedToken),
      );
      if (firstResponse.status !== 401) {
        return firstResponse;
      }

      const refreshed = await oauthManager.refreshOnUnauthorized(
        targetId,
        userRef,
        usedToken,
        card,
      );
      if (!refreshed) {
        await firstResponse.arrayBuffer().catch(() => undefined);
        throw new A2AAuthRequiredError(targetId);
      }

      currentToken = refreshed;
      if (!isRetryableBody(init?.body)) {
        return firstResponse;
      }
      await firstResponse.arrayBuffer().catch(() => undefined);
      const retryResponse = await safeBase(
        input,
        withAuthorizationHeader(init, refreshed),
      );
      if (retryResponse.status === 401) {
        await retryResponse.arrayBuffer().catch(() => undefined);
        throw new A2AAuthRequiredError(targetId);
      }
      return retryResponse;
    };
  }

  private getClientCredentialsFetch(
    options: A2ARuntimeOptions,
    auth: OAuth2ClientCredentialsAuthConfig,
  ): typeof fetch {
    const cacheKey = [
      auth.tokenUrl,
      auth.clientId,
      auth.scope ?? '',
      auth.audience ?? '',
      options.allowHttp ? '1' : '0',
      options.allowPrivateNetwork ? '1' : '0',
    ].join('|');
    const cached = this.clientCredentialsFetchCache.get(cacheKey);
    if (cached) return cached;

    const safeBase = createSafeFetch(this.baseFetch, {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: this.deps.dnsLookup,
    });
    const oauthFetch = createOAuth2ClientCredentialsFetch(auth, {
      fetchImpl: safeBase,
      now: this.deps.now,
    });
    this.clientCredentialsFetchCache.set(cacheKey, oauthFetch);
    return oauthFetch;
  }
}
