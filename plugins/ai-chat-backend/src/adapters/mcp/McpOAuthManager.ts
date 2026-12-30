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

import { randomBytes } from 'node:crypto';
import type { LoggerService } from '@backstage/backend-plugin-api';
import { NotFoundError } from '@backstage/errors';
import {
  assertSafeExternalUrl,
  createSafeExternalFetch,
  type DnsLookupFn,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  auth,
  discoverOAuthServerInfo,
  refreshAuthorization,
  selectClientAuthMethod,
  selectResourceURL,
  UnauthorizedError,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from '@modelcontextprotocol/sdk/client/auth.js';
import {
  InvalidClientError,
  InvalidGrantError,
  UnauthorizedClientError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type {
  OAuthClientInformationFull,
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  isOAuthMcpServer,
  type McpHttpTransport,
  type McpOAuthGlobalConfig,
  type McpServerConfig,
  type McpServerOAuthConfig,
} from '../../config/mcp';
import type { McpCredentialExtras } from './mcpCredentials';
import type { McpOAuthStore } from './KnexMcpOAuthStore';
import { safeMcpError } from './safeMcpError';

/** Single-use PKCE state lifetime (10 minutes). */
const OAUTH_STATE_TTL_MS = 10 * 60_000;
/** Proactively refresh access tokens expiring within 60 seconds. */
const REFRESH_SKEW_MS = 60_000;
const CLIENT_NAME = 'Backstage AI Chat';

export type McpOAuthServerStatus =
  | 'connected'
  | 'disconnected'
  | 'reauth_required';

export type McpServerStatusView = {
  id: string;
  prefix: string;
  status: McpOAuthServerStatus;
  expiresAt?: string;
  updatedAt?: string;
};

export type StartMcpOAuthResult = {
  authorizationUrl: string;
};

export type CompleteMcpOAuthCallbackResult = {
  redirectUrl: string;
};

type OAuthMcpServer = McpServerConfig & {
  auth: McpServerOAuthConfig;
  transport: McpHttpTransport;
};

export type McpOAuthManagerOptions = {
  servers: readonly McpServerConfig[];
  oauth?: McpOAuthGlobalConfig;
  store?: McpOAuthStore;
  logger: LoggerService;
  now?: () => number;
  /** Optional base fetch override (wrapped by `createSafeExternalFetch`). */
  fetchImpl?: typeof fetch;
  /** Optional DNS lookup override for SSRF protection tests. */
  dnsLookup?: DnsLookupFn;
  /** Tears down a user's pooled MCP connection after re-auth or disconnect. */
  onCloseUserConnection?: (serverId: string, userRef: string) => Promise<void>;
};

/**
 * Coordinates per-user MCP OAuth 2.1 authorization, encrypted persistence,
 * issuer binding, RFC 9207 `iss` validation, SSRF-safe discovery/token calls,
 * and per-`(serverId, userRef)` single-flight refresh locking.
 */
export class McpOAuthManager {
  private readonly oauthServers = new Map<string, OAuthMcpServer>();
  private readonly inFlightRefreshes = new Map<
    string,
    Promise<OAuthTokens | undefined>
  >();
  private readonly now: () => number;

  constructor(private readonly options: McpOAuthManagerOptions) {
    this.now = options.now ?? Date.now;
    for (const server of options.servers) {
      if (isOAuthMcpServer(server)) {
        this.oauthServers.set(server.id, server);
      }
    }
  }

  /** Server ids configured with `auth.mode: oauth`. */
  oauthServerIds(): ReadonlySet<string> {
    return new Set(this.oauthServers.keys());
  }

  /** True when `serverId` is configured with `auth.mode: oauth`. */
  isOAuthServer(serverId: string): boolean {
    return this.oauthServers.has(serverId);
  }

  /**
   * Lists OAuth-enabled MCP servers and the calling user's personal connection
   * status. Never returns secrets, tokens, or internal server URLs.
   */
  async listServersForUser(userRef: string): Promise<McpServerStatusView[]> {
    if (this.oauthServers.size === 0 || !this.options.store) {
      return [];
    }
    const summaries = await this.options.store.listUserTokens(userRef);
    const byServer = new Map(summaries.map(item => [item.serverId, item]));
    const nowMs = this.now();
    const out: McpServerStatusView[] = [];
    for (const server of this.oauthServers.values()) {
      const stored = byServer.get(server.id);
      if (!stored) {
        out.push({
          id: server.id,
          prefix: server.prefix,
          status: 'disconnected',
        });
        continue;
      }
      const expiredWithoutRefresh =
        !stored.hasRefreshToken &&
        stored.expiresAt !== undefined &&
        Date.parse(stored.expiresAt) <= nowMs;
      const status: McpOAuthServerStatus =
        stored.status === 'reauth_required' || expiredWithoutRefresh
          ? 'reauth_required'
          : 'connected';
      out.push({
        id: server.id,
        prefix: server.prefix,
        status,
        ...(stored.expiresAt ? { expiresAt: stored.expiresAt } : {}),
        updatedAt: stored.updatedAt,
      });
    }
    return out;
  }

  /**
   * Starts interactive OAuth 2.1 Authorization Code + PKCE for one user and
   * MCP server, persists single-use state, and returns `{ authorizationUrl }`.
   */
  async startOAuth(
    serverId: string,
    userRef: string,
    redirectAfter?: string,
  ): Promise<StartMcpOAuthResult> {
    const server = this.requireOAuthServer(serverId);
    const { oauth, store } = this.requireOAuthDeps();
    const safeFetch = this.safeFetchFor(server.auth);
    const state = randomBytes(32).toString('base64url');
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    const prebuiltDiscovery = await this.prebuiltDiscoveryFor(server);
    let capturedDiscovery: OAuthDiscoveryState | undefined = prebuiltDiscovery;
    let capturedIssuer: string | undefined = prebuiltDiscovery
      ? this.canonicalIssuerOf(prebuiltDiscovery, server.auth)
      : undefined;
    let capturedVerifier: string | undefined;
    let capturedAuthUrl: string | undefined;

    const clientMetadata = this.clientMetadataFor(
      server.auth,
      oauth.redirectUri,
    );
    const provider: OAuthClientProvider = {
      get redirectUrl() {
        return oauth.redirectUri;
      },
      ...(server.auth.clientMetadataUrl && !server.auth.clientId
        ? { clientMetadataUrl: server.auth.clientMetadataUrl }
        : {}),
      get clientMetadata() {
        return clientMetadata;
      },
      state: () => state,
      discoveryState: () => prebuiltDiscovery,
      saveDiscoveryState: async discovered => {
        const merged = this.applyStaticOverrides(discovered, server.auth);
        const lockedIssuer = await this.validateDiscovery(merged, server.auth);
        capturedDiscovery = merged;
        capturedIssuer = lockedIssuer;
      },
      clientInformation: async () => {
        const issuer = capturedIssuer ?? server.auth.expectedIssuer;
        if (server.auth.clientId) {
          return {
            client_id: server.auth.clientId,
            ...(server.auth.clientSecret
              ? { client_secret: server.auth.clientSecret }
              : {}),
            ...(issuer ? { issuer } : {}),
          };
        }
        if (server.auth.clientMetadataUrl) {
          return undefined;
        }
        if (server.auth.allowDynamicRegistration && issuer) {
          return store.getClient(server.id, issuer);
        }
        return undefined;
      },
      ...(!server.auth.clientId && server.auth.allowDynamicRegistration
        ? {
            saveClientInformation: async (
              info: OAuthClientInformationMixed,
            ) => {
              const issuer =
                info.issuer ?? capturedIssuer ?? server.auth.expectedIssuer;
              if (!issuer) return;
              await store.saveClient(
                server.id,
                issuer,
                { ...info, issuer } as OAuthClientInformationFull,
                nowIso,
              );
            },
          }
        : {}),
      tokens: () => undefined,
      saveTokens: () => undefined,
      saveCodeVerifier: verifier => {
        capturedVerifier = verifier;
      },
      codeVerifier: () => {
        if (!capturedVerifier) {
          throw new Error('PKCE code verifier was not initialized');
        }
        return capturedVerifier;
      },
      redirectToAuthorization: async url => {
        await this.assertSafeUrl(url.toString(), server.auth);
        capturedAuthUrl = url.toString();
      },
    };

    const result = await auth(provider, {
      serverUrl: server.transport.url,
      ...(server.auth.scopes && server.auth.scopes.length > 0
        ? { scope: server.auth.scopes.join(' ') }
        : {}),
      fetchFn: safeFetch,
    });

    if (
      result !== 'REDIRECT' ||
      !capturedAuthUrl ||
      !capturedVerifier ||
      !capturedDiscovery ||
      !capturedIssuer
    ) {
      throw new Error(
        `MCP server ${server.id} did not produce an OAuth authorization URL`,
      );
    }

    const cleanRedirectAfter = sanitizeRelativePath(redirectAfter);
    await store.createState({
      state,
      userRef,
      serverId: server.id,
      codeVerifier: capturedVerifier,
      expectedIssuer: capturedIssuer,
      discovery: capturedDiscovery,
      ...(cleanRedirectAfter ? { redirectAfter: cleanRedirectAfter } : {}),
      expiresAt: new Date(nowMs + OAUTH_STATE_TTL_MS).toISOString(),
      createdAt: nowIso,
    });

    return { authorizationUrl: capturedAuthUrl };
  }

  /**
   * Completes `GET /mcp/oauth/callback`: atomically consumes single-use state,
   * requires that `browserUserRef` is the user who started the flow, verifies RFC 9207 `iss` and `expectedIssuer`, exchanges the authorization
   * code, saves encrypted tokens, tears down any stale user connection, and
   * returns the safe 302 redirect URL.
   */
  async completeCallback(
    query: {
      state?: string;
      code?: string;
      iss?: string;
      error?: string;
    },
    browserUserRef: string | undefined,
  ): Promise<CompleteMcpOAuthCallbackResult> {
    const { oauth, store } = this.requireOAuthDeps();
    const defaultReturn = this.buildReturnUrl(oauth, undefined);
    const state = query.state?.trim();
    if (!state) {
      return {
        redirectUrl: this.withAuthError(defaultReturn, oauth, 'invalid_state'),
      };
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const stored = await store.consumeState(state, nowIso);
    if (!stored) {
      return {
        redirectUrl: this.withAuthError(defaultReturn, oauth, 'invalid_state'),
      };
    }

    const returnUrl = this.buildReturnUrl(oauth, stored.redirectAfter);
    // The tokens are stored for the user who started the flow, so only the
    // browser of that user may finish it.
    if (browserUserRef !== stored.userRef) {
      this.options.logger.warn(
        `MCP OAuth callback rejected for server ${stored.serverId}: not the browser of the user who started the sign-in`,
      );
      return {
        redirectUrl: this.withAuthError(returnUrl, oauth, 'user_mismatch'),
      };
    }

    const server = this.oauthServers.get(stored.serverId);
    if (!server) {
      return {
        redirectUrl: this.withAuthError(returnUrl, oauth, 'server_not_found'),
      };
    }

    const oauthError = query.error?.trim();
    if (oauthError) {
      return {
        redirectUrl: this.withAuthError(
          returnUrl,
          oauth,
          sanitizeErrorCode(oauthError),
        ),
      };
    }

    if (
      server.auth.expectedIssuer &&
      !issuersEqual(stored.expectedIssuer, server.auth.expectedIssuer)
    ) {
      return {
        redirectUrl: this.withAuthError(returnUrl, oauth, 'issuer_mismatch'),
      };
    }

    // RFC 9207 issuer identification validation.
    const callbackIss = query.iss?.trim();
    const issSupported = hasIssParameterSupport(
      stored.discovery.authorizationServerMetadata,
    );
    if (callbackIss) {
      if (!issuersEqual(callbackIss, stored.expectedIssuer)) {
        this.options.logger.warn(
          `MCP OAuth callback rejected for server ${server.id}: RFC 9207 iss mismatch`,
        );
        return {
          redirectUrl: this.withAuthError(returnUrl, oauth, 'issuer_mismatch'),
        };
      }
    } else if (issSupported) {
      this.options.logger.warn(
        `MCP OAuth callback rejected for server ${server.id}: missing required RFC 9207 iss parameter`,
      );
      return {
        redirectUrl: this.withAuthError(returnUrl, oauth, 'issuer_missing'),
      };
    }

    const code = query.code?.trim();
    if (!code) {
      return {
        redirectUrl: this.withAuthError(returnUrl, oauth, 'missing_code'),
      };
    }

    const safeFetch = this.safeFetchFor(server.auth);
    try {
      await this.validateDiscovery(stored.discovery, server.auth);
      const clientInfo = await this.resolveStoredClient(
        server,
        stored.expectedIssuer,
        stored.discovery,
      );
      if (!clientInfo) {
        return {
          redirectUrl: this.withAuthError(returnUrl, oauth, 'client_not_found'),
        };
      }
      const clientMetadata = this.clientMetadataFor(
        server.auth,
        oauth.redirectUri,
      );
      let savedTokens: OAuthTokens | undefined;
      const callbackProvider: OAuthClientProvider = {
        get redirectUrl() {
          return oauth.redirectUri;
        },
        ...(server.auth.clientMetadataUrl && !server.auth.clientId
          ? { clientMetadataUrl: server.auth.clientMetadataUrl }
          : {}),
        get clientMetadata() {
          return clientMetadata;
        },
        discoveryState: () => stored.discovery,
        clientInformation: () => clientInfo,
        tokens: () => undefined,
        saveTokens: async tokens => {
          savedTokens = { ...tokens, issuer: stored.expectedIssuer };
        },
        saveCodeVerifier: () => undefined,
        codeVerifier: () => stored.codeVerifier,
        redirectToAuthorization: () => {
          throw new UnauthorizedError('Unexpected redirect during callback');
        },
      };

      const result = await auth(callbackProvider, {
        serverUrl: server.transport.url,
        authorizationCode: code,
        ...(server.auth.scopes && server.auth.scopes.length > 0
          ? { scope: server.auth.scopes.join(' ') }
          : {}),
        fetchFn: safeFetch,
      });

      if (result !== 'AUTHORIZED' || !savedTokens) {
        return {
          redirectUrl: this.withAuthError(
            returnUrl,
            oauth,
            'token_exchange_failed',
          ),
        };
      }

      const expiresAt =
        typeof savedTokens.expires_in === 'number' &&
        Number.isFinite(savedTokens.expires_in)
          ? new Date(nowMs + savedTokens.expires_in * 1000).toISOString()
          : undefined;

      await store.saveToken({
        userRef: stored.userRef,
        serverId: server.id,
        tokens: savedTokens,
        issuer: stored.expectedIssuer,
        status: 'connected',
        hasRefreshToken: Boolean(savedTokens.refresh_token),
        ...(expiresAt ? { expiresAt } : {}),
        discovery: stored.discovery,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await this.options.onCloseUserConnection?.(server.id, stored.userRef);
      return { redirectUrl: returnUrl };
    } catch (error) {
      this.options.logger.warn(
        `MCP OAuth callback token exchange failed for server ${
          server.id
        }: ${safeMcpError(error)}`,
      );
      return {
        redirectUrl: this.withAuthError(
          returnUrl,
          oauth,
          'token_exchange_failed',
        ),
      };
    }
  }

  /**
   * Revokes (best-effort RFC 7009), deletes persisted tokens, and closes the
   * user's pooled MCP connection.
   */
  async disconnect(serverId: string, userRef: string): Promise<void> {
    const server = this.requireOAuthServer(serverId);
    const { store } = this.requireOAuthDeps();
    const existing = await store.getToken(userRef, server.id);
    if (existing) {
      await this.bestEffortRevoke(
        server,
        existing.tokens,
        existing.issuer,
        existing.discovery,
      );
      await store.deleteToken(userRef, server.id);
    }
    await this.options.onCloseUserConnection?.(server.id, userRef);
  }

  /**
   * Resolves per-user Bearer credentials for an OAuth MCP server, proactively
   * refreshing near-expiry tokens through the single-flight lock. Returns
   * `undefined` when disconnected or re-auth is required (fail-closed).
   */
  async getCredentialsForUser(
    serverId: string,
    userRef: string,
  ): Promise<McpCredentialExtras | undefined> {
    const server = this.oauthServers.get(serverId);
    if (!server || !this.options.store) return undefined;
    const record = await this.options.store.getToken(userRef, server.id);
    if (!record || record.status === 'reauth_required') {
      return undefined;
    }
    if (
      server.auth.expectedIssuer &&
      !issuersEqual(record.issuer, server.auth.expectedIssuer)
    ) {
      await this.options.store.markReauthRequired(
        userRef,
        server.id,
        new Date(this.now()).toISOString(),
      );
      return undefined;
    }
    const needsProactiveRefresh =
      record.expiresAt !== undefined &&
      Date.parse(record.expiresAt) - this.now() <= REFRESH_SKEW_MS;
    if (needsProactiveRefresh) {
      const refreshed = await this.refreshSingleFlight(
        server,
        userRef,
        record.tokens.access_token,
      );
      if (!refreshed) return undefined;
      return {
        headers: { Authorization: `Bearer ${refreshed.access_token}` },
      };
    }
    return {
      headers: { Authorization: `Bearer ${record.tokens.access_token}` },
    };
  }

  /**
   * Reactive HTTP 401 refresh hook guarded by the per-`(serverId, userRef)`
   * single-flight lock. Prevents concurrent 401 bursts from replaying a
   * rotating refresh token.
   */
  async refreshOnUnauthorized(
    serverId: string,
    userRef: string,
    failedAccessToken: string | undefined,
  ): Promise<McpCredentialExtras | undefined> {
    const server = this.oauthServers.get(serverId);
    if (!server || !this.options.store) return undefined;
    const refreshed = await this.refreshSingleFlight(
      server,
      userRef,
      failedAccessToken,
    );
    if (!refreshed) return undefined;
    return {
      headers: { Authorization: `Bearer ${refreshed.access_token}` },
    };
  }

  /**
   * Non-interactive SDK `OAuthClientProvider` backed by the encrypted store.
   * Never initiates a browser redirect; throws `UnauthorizedError` if user
   * interaction is required.
   */
  createNonInteractiveProvider(
    serverId: string,
    userRef: string,
  ): OAuthClientProvider {
    const server = this.requireOAuthServer(serverId);
    const { oauth, store } = this.requireOAuthDeps();
    const clientMetadata = this.clientMetadataFor(
      server.auth,
      oauth.redirectUri,
    );
    return {
      get redirectUrl() {
        return oauth.redirectUri;
      },
      ...(server.auth.clientMetadataUrl && !server.auth.clientId
        ? { clientMetadataUrl: server.auth.clientMetadataUrl }
        : {}),
      get clientMetadata() {
        return clientMetadata;
      },
      discoveryState: async () => {
        const record = await store.getToken(userRef, server.id);
        return record?.discovery ?? (await this.prebuiltDiscoveryFor(server));
      },
      clientInformation: async () => {
        const record = await store.getToken(userRef, server.id);
        const issuer = record?.issuer ?? server.auth.expectedIssuer;
        return issuer ? this.resolveStoredClient(server, issuer) : undefined;
      },
      tokens: async () => {
        const record = await store.getToken(userRef, server.id);
        if (!record || record.status === 'reauth_required') return undefined;
        return { ...record.tokens, issuer: record.issuer };
      },
      saveTokens: async tokens => {
        const existing = await store.getToken(userRef, server.id);
        const issuer =
          tokens.issuer ?? existing?.issuer ?? server.auth.expectedIssuer;
        if (!issuer) {
          throw new UnauthorizedError(
            'Cannot save MCP OAuth tokens without issuer',
          );
        }
        const nowMs = this.now();
        const nowIso = new Date(nowMs).toISOString();
        const expiresAt =
          typeof tokens.expires_in === 'number' &&
          Number.isFinite(tokens.expires_in)
            ? new Date(nowMs + tokens.expires_in * 1000).toISOString()
            : undefined;
        await store.saveToken({
          userRef,
          serverId: server.id,
          tokens: { ...tokens, issuer },
          issuer,
          status: 'connected',
          hasRefreshToken: Boolean(tokens.refresh_token),
          ...(expiresAt ? { expiresAt } : {}),
          ...(existing?.discovery ? { discovery: existing.discovery } : {}),
          createdAt: existing?.createdAt ?? nowIso,
          updatedAt: nowIso,
        });
      },
      invalidateCredentials: async scope => {
        if (scope === 'tokens' || scope === 'all') {
          await store.markReauthRequired(
            userRef,
            server.id,
            new Date(this.now()).toISOString(),
          );
        }
      },
      saveCodeVerifier: () => undefined,
      codeVerifier: () => {
        throw new UnauthorizedError('Interactive authorization is required');
      },
      redirectToAuthorization: () => {
        throw new UnauthorizedError('Interactive authorization is required');
      },
    };
  }

  private refreshSingleFlight(
    server: OAuthMcpServer,
    userRef: string,
    failedAccessToken: string | undefined,
  ): Promise<OAuthTokens | undefined> {
    const lockKey = `${server.id}\0${userRef}`;
    const existing = this.inFlightRefreshes.get(lockKey);
    if (existing) {
      return existing;
    }
    const pending = this.executeRefresh(
      server,
      userRef,
      failedAccessToken,
    ).finally(() => {
      if (this.inFlightRefreshes.get(lockKey) === pending) {
        this.inFlightRefreshes.delete(lockKey);
      }
    });
    this.inFlightRefreshes.set(lockKey, pending);
    return pending;
  }

  private async executeRefresh(
    server: OAuthMcpServer,
    userRef: string,
    failedAccessToken: string | undefined,
  ): Promise<OAuthTokens | undefined> {
    const { store } = this.requireOAuthDeps();
    const record = await store.getToken(userRef, server.id);
    if (!record || record.status === 'reauth_required') {
      return undefined;
    }
    // Another concurrent caller already rotated the token.
    if (failedAccessToken && record.tokens.access_token !== failedAccessToken) {
      return record.tokens;
    }
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    if (
      server.auth.expectedIssuer &&
      !issuersEqual(record.issuer, server.auth.expectedIssuer)
    ) {
      await store.markReauthRequired(userRef, server.id, nowIso);
      return undefined;
    }
    if (!record.tokens.refresh_token) {
      await store.markReauthRequired(userRef, server.id, nowIso);
      return undefined;
    }

    const safeFetch = this.safeFetchFor(server.auth);
    let discovery =
      record.discovery ?? (await this.prebuiltDiscoveryFor(server));
    if (!discovery) {
      const info = await discoverOAuthServerInfo(server.transport.url, {
        fetchFn: safeFetch,
      });
      discovery = this.applyStaticOverrides(info, server.auth);
    }
    try {
      const lockedIssuer = await this.validateDiscovery(discovery, server.auth);
      if (!issuersEqual(lockedIssuer, record.issuer)) {
        this.options.logger.warn(
          `MCP server ${server.id}: refresh aborted due to issuer mismatch`,
        );
        await store.markReauthRequired(userRef, server.id, nowIso);
        return undefined;
      }
      const clientInformation = await this.resolveStoredClient(
        server,
        record.issuer,
        discovery,
      );
      if (!clientInformation) {
        await store.markReauthRequired(userRef, server.id, nowIso);
        return undefined;
      }
      const nonInteractive = this.createNonInteractiveProvider(
        server.id,
        userRef,
      );
      const selectedResource = await selectResourceURL(
        server.transport.url,
        nonInteractive,
        discovery.resourceMetadata,
      );
      const resource =
        selectedResource && discovery.resourceMetadata
          ? discovery.resourceMetadata.resource
          : selectedResource;

      const newTokens = await refreshAuthorization(
        discovery.authorizationServerUrl,
        {
          metadata: discovery.authorizationServerMetadata,
          clientInformation,
          refreshToken: record.tokens.refresh_token,
          resource,
          fetchFn: safeFetch,
        },
      );

      const savedNowMs = this.now();
      const savedNowIso = new Date(savedNowMs).toISOString();
      const mergedTokens: OAuthTokens = {
        ...newTokens,
        refresh_token: newTokens.refresh_token ?? record.tokens.refresh_token,
        issuer: record.issuer,
      };
      const expiresAt =
        typeof mergedTokens.expires_in === 'number' &&
        Number.isFinite(mergedTokens.expires_in)
          ? new Date(savedNowMs + mergedTokens.expires_in * 1000).toISOString()
          : undefined;
      await store.saveToken({
        userRef,
        serverId: server.id,
        tokens: mergedTokens,
        issuer: record.issuer,
        status: 'connected',
        hasRefreshToken: Boolean(mergedTokens.refresh_token),
        ...(expiresAt ? { expiresAt } : {}),
        discovery,
        createdAt: record.createdAt,
        updatedAt: savedNowIso,
      });
      return mergedTokens;
    } catch (error) {
      this.options.logger.warn(
        `MCP server ${server.id}: token refresh failed: ${safeMcpError(error)}`,
      );
      if (
        error instanceof InvalidGrantError ||
        error instanceof InvalidClientError ||
        error instanceof UnauthorizedClientError
      ) {
        await store.markReauthRequired(
          userRef,
          server.id,
          new Date(this.now()).toISOString(),
        );
      }
      return undefined;
    }
  }

  private async bestEffortRevoke(
    server: OAuthMcpServer,
    tokens: OAuthTokens,
    issuer: string,
    discovery?: OAuthDiscoveryState,
  ): Promise<void> {
    const endpoint = revocationEndpointOf(
      discovery?.authorizationServerMetadata,
    );
    if (!endpoint) return;
    try {
      await this.assertSafeUrl(endpoint, server.auth);
      const clientInfo = await this.resolveStoredClient(
        server,
        issuer,
        discovery,
      );
      if (!clientInfo) return;
      const safeFetch = this.safeFetchFor(server.auth);
      const headers = new Headers({
        'Content-Type': 'application/x-www-form-urlencoded',
      });
      const params = new URLSearchParams({
        token: tokens.refresh_token ?? tokens.access_token,
        ...(tokens.refresh_token
          ? { token_type_hint: 'refresh_token' }
          : { token_type_hint: 'access_token' }),
      });
      const supported =
        revocationAuthMethodsOf(discovery?.authorizationServerMetadata) ??
        discovery?.authorizationServerMetadata
          ?.token_endpoint_auth_methods_supported ??
        [];
      const method = selectClientAuthMethod(clientInfo, supported);
      if (method === 'client_secret_basic' && clientInfo.client_secret) {
        headers.set(
          'Authorization',
          `Basic ${Buffer.from(
            `${clientInfo.client_id}:${clientInfo.client_secret}`,
          ).toString('base64')}`,
        );
      } else if (method === 'client_secret_post') {
        params.set('client_id', clientInfo.client_id);
        if (clientInfo.client_secret) {
          params.set('client_secret', clientInfo.client_secret);
        }
      } else {
        params.set('client_id', clientInfo.client_id);
      }
      const res = await safeFetch(endpoint, {
        method: 'POST',
        headers,
        body: params,
      });
      await res.body?.cancel().catch(() => {});
    } catch (error) {
      this.options.logger.warn(
        `MCP server ${
          server.id
        }: token revocation failed (local token still removed): ${safeMcpError(
          error,
        )}`,
      );
    }
  }

  private async resolveStoredClient(
    server: OAuthMcpServer,
    issuer: string,
    discovery?: OAuthDiscoveryState,
  ): Promise<OAuthClientInformationMixed | undefined> {
    if (server.auth.clientId) {
      return {
        client_id: server.auth.clientId,
        ...(server.auth.clientSecret
          ? { client_secret: server.auth.clientSecret }
          : {}),
        issuer,
      };
    }
    const cimdSupported =
      discovery?.authorizationServerMetadata
        ?.client_id_metadata_document_supported === true;
    if (
      server.auth.clientMetadataUrl &&
      (cimdSupported || !server.auth.allowDynamicRegistration)
    ) {
      return {
        client_id: server.auth.clientMetadataUrl,
        issuer,
      };
    }
    if (server.auth.allowDynamicRegistration && this.options.store) {
      return this.options.store.getClient(server.id, issuer);
    }
    return undefined;
  }

  private async prebuiltDiscoveryFor(
    server: OAuthMcpServer,
  ): Promise<OAuthDiscoveryState | undefined> {
    const { authorizationUrl, tokenUrl, expectedIssuer } = server.auth;
    if (!authorizationUrl || !tokenUrl) return undefined;
    await this.assertSafeUrl(authorizationUrl, server.auth);
    await this.assertSafeUrl(tokenUrl, server.auth);
    const issuer = expectedIssuer ?? new URL(authorizationUrl).origin;
    return {
      authorizationServerUrl: issuer,
      authorizationServerMetadata: {
        issuer,
        authorization_endpoint: authorizationUrl,
        token_endpoint: tokenUrl,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      },
    };
  }

  private applyStaticOverrides(
    discovered: OAuthDiscoveryState,
    authConfig: McpServerOAuthConfig,
  ): OAuthDiscoveryState {
    if (!authConfig.authorizationUrl && !authConfig.tokenUrl) {
      return discovered;
    }
    const baseIssuer =
      discovered.authorizationServerMetadata?.issuer ??
      authConfig.expectedIssuer ??
      discovered.authorizationServerUrl;
    const baseMeta = discovered.authorizationServerMetadata ?? {
      issuer: baseIssuer,
      authorization_endpoint:
        authConfig.authorizationUrl ??
        new URL('/authorize', discovered.authorizationServerUrl).toString(),
      token_endpoint:
        authConfig.tokenUrl ??
        new URL('/token', discovered.authorizationServerUrl).toString(),
      response_types_supported: ['code'],
    };
    return {
      ...discovered,
      authorizationServerMetadata: {
        ...baseMeta,
        ...(authConfig.authorizationUrl
          ? { authorization_endpoint: authConfig.authorizationUrl }
          : {}),
        ...(authConfig.tokenUrl ? { token_endpoint: authConfig.tokenUrl } : {}),
      },
    };
  }

  private canonicalIssuerOf(
    discovered: OAuthDiscoveryState,
    authConfig: McpServerOAuthConfig,
  ): string {
    return (
      discovered.authorizationServerMetadata?.issuer ??
      authConfig.expectedIssuer ??
      discovered.authorizationServerUrl
    );
  }

  private async validateDiscovery(
    discovered: OAuthDiscoveryState,
    authConfig: McpServerOAuthConfig,
  ): Promise<string> {
    const metadata = discovered.authorizationServerMetadata;
    const lockedIssuer = this.canonicalIssuerOf(discovered, authConfig);
    if (authConfig.expectedIssuer) {
      const expected = authConfig.expectedIssuer;
      if (metadata?.issuer && !issuersEqual(metadata.issuer, expected)) {
        throw new Error(
          `OAuth authorization server issuer mismatch (expected ${expected})`,
        );
      }
      const hasEndpointOverride = Boolean(
        authConfig.authorizationUrl || authConfig.tokenUrl,
      );
      if (
        !hasEndpointOverride &&
        !issuersEqual(discovered.authorizationServerUrl, expected)
      ) {
        throw new Error(
          `OAuth authorization server URL does not match expectedIssuer (${expected})`,
        );
      }
      if (!issuersEqual(lockedIssuer, expected)) {
        throw new Error(
          `OAuth issuer does not match expectedIssuer (${expected})`,
        );
      }
    }
    if (metadata?.authorization_endpoint) {
      await this.assertSafeUrl(metadata.authorization_endpoint, authConfig);
    }
    if (metadata?.token_endpoint) {
      await this.assertSafeUrl(metadata.token_endpoint, authConfig);
    }
    if (metadata?.registration_endpoint) {
      await this.assertSafeUrl(metadata.registration_endpoint, authConfig);
    }
    const revocationEndpoint = revocationEndpointOf(metadata);
    if (revocationEndpoint) {
      await this.assertSafeUrl(revocationEndpoint, authConfig);
    }
    return lockedIssuer;
  }

  private clientMetadataFor(
    authConfig: McpServerOAuthConfig,
    redirectUri: string,
  ): OAuthClientMetadata {
    return {
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: authConfig.clientSecret
        ? 'client_secret_basic'
        : 'none',
      ...(authConfig.scopes && authConfig.scopes.length > 0
        ? { scope: authConfig.scopes.join(' ') }
        : {}),
    };
  }

  private safeFetchFor(authConfig: McpServerOAuthConfig): FetchLike {
    const safeFetch = createSafeExternalFetch(this.options.fetchImpl ?? fetch, {
      allowHttp: authConfig.allowHttp,
      allowPrivateNetwork: authConfig.allowPrivateNetwork,
      ...(this.options.dnsLookup ? { dnsLookup: this.options.dnsLookup } : {}),
    });
    return (url, init) => safeFetch(url, init);
  }

  private async assertSafeUrl(
    url: string,
    authConfig: McpServerOAuthConfig,
  ): Promise<void> {
    await assertSafeExternalUrl(url, {
      allowHttp: authConfig.allowHttp,
      allowPrivateNetwork: authConfig.allowPrivateNetwork,
      ...(this.options.dnsLookup ? { dnsLookup: this.options.dnsLookup } : {}),
    });
  }

  private requireOAuthServer(serverId: string): OAuthMcpServer {
    const server = this.oauthServers.get(serverId);
    if (!server) {
      throw new NotFoundError(
        `MCP server ${serverId} is not configured with OAuth`,
      );
    }
    return server;
  }

  private requireOAuthDeps(): {
    oauth: McpOAuthGlobalConfig;
    store: McpOAuthStore;
  } {
    if (!this.options.oauth || !this.options.store) {
      throw new NotFoundError('MCP OAuth is not configured');
    }
    return { oauth: this.options.oauth, store: this.options.store };
  }

  private buildReturnUrl(
    oauth: McpOAuthGlobalConfig,
    redirectAfter: string | undefined,
  ): string {
    const path = sanitizeRelativePath(redirectAfter) ?? '/';
    return oauth.frontendReturnBaseUrl
      ? `${oauth.frontendReturnBaseUrl}${path}`
      : path;
  }

  private withAuthError(
    returnUrl: string,
    oauth: McpOAuthGlobalConfig,
    code: string,
  ): string {
    const url = new URL(returnUrl, 'http://localhost');
    url.searchParams.set('mcpAuthError', code.slice(0, 64));
    return oauth.frontendReturnBaseUrl
      ? url.toString()
      : `${url.pathname}${url.search}`;
  }
}

export function normalizeIssuer(value: string): string {
  try {
    return new URL(value).href.replace(/\/+$/, '');
  } catch {
    return value.trim().replace(/\/+$/, '');
  }
}

export function issuersEqual(a: string, b: string): boolean {
  return normalizeIssuer(a) === normalizeIssuer(b);
}

function sanitizeRelativePath(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return undefined;
  if (/[\r\n]/.test(trimmed)) return undefined;
  return trimmed;
}

function sanitizeErrorCode(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned || 'oauth_error';
}

function hasIssParameterSupport(
  metadata: OAuthDiscoveryState['authorizationServerMetadata'],
): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  return (
    (metadata as Record<string, unknown>)
      .authorization_response_iss_parameter_supported === true
  );
}

function revocationEndpointOf(
  metadata: OAuthDiscoveryState['authorizationServerMetadata'],
): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const val = (metadata as Record<string, unknown>).revocation_endpoint;
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function revocationAuthMethodsOf(
  metadata: OAuthDiscoveryState['authorizationServerMetadata'],
): string[] | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const val = (metadata as Record<string, unknown>)
    .revocation_endpoint_auth_methods_supported;
  return Array.isArray(val)
    ? val.filter((item): item is string => typeof item === 'string')
    : undefined;
}
