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

import { createHash, randomBytes } from 'node:crypto';
import type { AgentCard } from '@a2a-js/sdk';
import type { LoggerService } from '@backstage/backend-plugin-api';
import { InputError, NotFoundError } from '@backstage/errors';
import {
  assertSafeExternalUrl,
  createSafeExternalFetch,
  type DnsLookupFn,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type {
  A2AOAuthGlobalConfig,
  A2AOAuthUserAuthOptions,
  A2ARuntimeOptions,
} from './config';
import type {
  KnexA2AOAuthStore,
  StoredA2ATokenPayload,
  StoredA2ATokenRecord,
} from './KnexA2AOAuthStore';

const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 30 * 1000;
const OAUTH_HTTP_TIMEOUT_MS = 15_000;

export type A2AOAuthTargetStatus =
  | 'connected'
  | 'disconnected'
  | 'reauth_required';

export type A2AOAuthTargetView = {
  id: string;
  status: A2AOAuthTargetStatus;
  expiresAt?: string;
};

export type RegisteredA2AOAuthTarget = {
  id: string;
  options: A2ARuntimeOptions;
  auth: A2AOAuthUserAuthOptions;
};

type ResolvedOAuthEndpoints = {
  issuer: string;
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl?: string;
  issSupported: boolean;
  scopes: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeIssuer(issuer: string): string {
  return issuer.trim().replace(/\/+$/, '');
}

function pkceChallengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function sanitizeRelativePath(raw: string | undefined): string {
  if (!raw) return '/ai-chat';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n]/.test(trimmed)
  ) {
    return '/ai-chat';
  }
  return trimmed;
}

function buildFrontendUrl(
  baseUrl: string,
  relativePath: string,
  params?: Record<string, string>,
): string {
  // Keep the sub path of `app.baseUrl`, without adding it twice.
  const base = new URL(baseUrl);
  const prefix = base.pathname.replace(/\/+$/, '');
  const path = sanitizeRelativePath(relativePath);
  const hasPrefix =
    prefix !== '' &&
    (path === prefix ||
      path.startsWith(`${prefix}/`) ||
      path.startsWith(`${prefix}?`));
  const url = new URL(
    hasPrefix
      ? `${base.origin}${path}`
      : `${baseUrl.replace(/\/+$/, '')}${path}`,
  );
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function extractCardOAuthHints(card: AgentCard | undefined): {
  authorizationUrl?: string;
  tokenUrl?: string;
  oauth2MetadataUrl?: string;
  scopes?: string[];
} {
  if (!card?.securitySchemes) return {};
  for (const scheme of Object.values(card.securitySchemes)) {
    if (scheme?.scheme?.$case === 'oauth2SecurityScheme') {
      const value = scheme.scheme.value;
      const flow = value.flows?.flow;
      const authCodeFlow =
        flow?.$case === 'authorizationCode' ? flow.value : undefined;
      const scopeKeys = authCodeFlow?.scopes
        ? Object.keys(authCodeFlow.scopes).filter(Boolean)
        : undefined;
      return {
        ...(authCodeFlow?.authorizationUrl
          ? { authorizationUrl: authCodeFlow.authorizationUrl }
          : {}),
        ...(authCodeFlow?.tokenUrl ? { tokenUrl: authCodeFlow.tokenUrl } : {}),
        ...(value.oauth2MetadataUrl
          ? { oauth2MetadataUrl: value.oauth2MetadataUrl }
          : {}),
        ...(scopeKeys && scopeKeys.length > 0 ? { scopes: scopeKeys } : {}),
      };
    }
  }
  return {};
}

export type A2AOAuthManagerDeps = {
  oauth: A2AOAuthGlobalConfig;
  store: KnexA2AOAuthStore;
  targets: ReadonlyMap<string, RegisteredA2AOAuthTarget>;
  resolveAgentCard?: (
    options: A2ARuntimeOptions,
  ) => Promise<AgentCard | undefined>;
  logger?: LoggerService;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
};

/**
 * Manages per-user OAuth 2.1 Authorization Code + PKCE flows, Agent Card
 * `securitySchemes` / RFC 8414 metadata discovery, `expectedIssuer` + RFC 9207
 * `iss` verification, SSRF-safe outbound fetches, encrypted persistence, and
 * per-`(targetId, userRef)` single-flight refresh locks for A2A targets/agents.
 */
export class A2AOAuthManager {
  private readonly baseFetch: typeof fetch;
  private readonly now: () => number;
  private readonly inflightRefresh = new Map<
    string,
    Promise<string | undefined>
  >();

  constructor(private readonly deps: A2AOAuthManagerDeps) {
    this.baseFetch = deps.fetchImpl ?? globalThis.fetch;
    this.now = deps.now ?? (() => Date.now());
  }

  hasTarget(targetId: string): boolean {
    return this.deps.targets.has(targetId);
  }

  getTarget(targetId: string): RegisteredA2AOAuthTarget | undefined {
    return this.deps.targets.get(targetId);
  }

  async listTargets(userRef: string): Promise<A2AOAuthTargetView[]> {
    const stored = await this.deps.store.listUserTokens(userRef);
    const byTarget = new Map(stored.map(row => [row.targetId, row]));
    const out: A2AOAuthTargetView[] = [];
    for (const [id] of this.deps.targets) {
      const row = byTarget.get(id);
      if (!row) {
        out.push({ id, status: 'disconnected' });
      } else if (row.reauthRequired) {
        out.push({
          id,
          status: 'reauth_required',
          ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
        });
      } else {
        out.push({
          id,
          status: 'connected',
          ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
        });
      }
    }
    return out;
  }

  private safeFetchFor(auth: A2AOAuthUserAuthOptions): typeof fetch {
    return createSafeExternalFetch(this.baseFetch, {
      allowHttp: auth.allowHttp,
      allowPrivateNetwork: auth.allowPrivateNetwork,
      dnsLookup: this.deps.dnsLookup,
      label: 'A2A OAuth endpoint',
    });
  }

  private async assertSafeOAuthUrl(
    url: string,
    auth: A2AOAuthUserAuthOptions,
  ): Promise<void> {
    await assertSafeExternalUrl(url, {
      allowHttp: auth.allowHttp,
      allowPrivateNetwork: auth.allowPrivateNetwork,
      dnsLookup: this.deps.dnsLookup,
      label: 'A2A OAuth endpoint',
    });
  }

  private async resolveEndpoints(
    target: RegisteredA2AOAuthTarget,
    card?: AgentCard,
  ): Promise<ResolvedOAuthEndpoints> {
    const { auth } = target;
    let resolvedCard = card;
    if (
      !resolvedCard &&
      (!auth.authorizationUrl || !auth.tokenUrl) &&
      this.deps.resolveAgentCard
    ) {
      try {
        resolvedCard = await this.deps.resolveAgentCard(target.options);
      } catch {
        // Fall through to expectedIssuer discovery or explicit overrides.
      }
    }

    const hints = extractCardOAuthHints(resolvedCard);
    let discoveredIssuer: string | undefined;
    let discoveredAuthUrl: string | undefined;
    let discoveredTokenUrl: string | undefined;
    let discoveredRevocationUrl: string | undefined;
    let issSupported = false;

    const metadataUrl =
      hints.oauth2MetadataUrl ||
      (auth.expectedIssuer && (!auth.authorizationUrl || !auth.tokenUrl)
        ? `${normalizeIssuer(
            auth.expectedIssuer,
          )}/.well-known/oauth-authorization-server`
        : undefined);

    if (metadataUrl) {
      await this.assertSafeOAuthUrl(metadataUrl, auth);
      const safeFetch = this.safeFetchFor(auth);
      const resp = await safeFetch(metadataUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
      });
      if (!resp.ok) {
        throw new Error(`A2A OAuth metadata discovery failed (${resp.status})`);
      }
      const meta = (await resp.json()) as unknown;
      if (!isRecord(meta)) {
        throw new Error('A2A OAuth metadata document is invalid');
      }
      if (typeof meta.issuer === 'string' && meta.issuer.trim()) {
        discoveredIssuer = meta.issuer.trim();
      }
      if (
        typeof meta.authorization_endpoint === 'string' &&
        meta.authorization_endpoint.trim()
      ) {
        discoveredAuthUrl = meta.authorization_endpoint.trim();
      }
      if (
        typeof meta.token_endpoint === 'string' &&
        meta.token_endpoint.trim()
      ) {
        discoveredTokenUrl = meta.token_endpoint.trim();
      }
      if (
        typeof meta.revocation_endpoint === 'string' &&
        meta.revocation_endpoint.trim()
      ) {
        discoveredRevocationUrl = meta.revocation_endpoint.trim();
      }
      issSupported =
        meta.authorization_response_iss_parameter_supported === true;
    }

    if (
      auth.expectedIssuer &&
      discoveredIssuer &&
      normalizeIssuer(discoveredIssuer) !== normalizeIssuer(auth.expectedIssuer)
    ) {
      throw new Error(
        `A2A OAuth issuer mismatch: expected "${auth.expectedIssuer}" but discovered "${discoveredIssuer}"`,
      );
    }

    const authorizationUrl =
      auth.authorizationUrl || discoveredAuthUrl || hints.authorizationUrl;
    const tokenUrl = auth.tokenUrl || discoveredTokenUrl || hints.tokenUrl;
    const revocationUrl = auth.revocationUrl || discoveredRevocationUrl;

    if (!authorizationUrl || !tokenUrl) {
      throw new Error(
        `A2A target "${target.id}" could not resolve OAuth authorizationUrl and tokenUrl from Agent Card or config`,
      );
    }

    await this.assertSafeOAuthUrl(authorizationUrl, auth);
    await this.assertSafeOAuthUrl(tokenUrl, auth);
    if (revocationUrl) {
      await this.assertSafeOAuthUrl(revocationUrl, auth);
    }

    const issuer =
      auth.expectedIssuer || discoveredIssuer || new URL(tokenUrl).origin;
    const scopes =
      auth.scopes && auth.scopes.length > 0 ? auth.scopes : hints.scopes ?? [];

    return {
      issuer,
      authorizationUrl,
      tokenUrl,
      ...(revocationUrl ? { revocationUrl } : {}),
      issSupported,
      scopes,
    };
  }

  async startAuthorization(
    targetId: string,
    userRef: string,
    options?: {
      redirectAfter?: string;
      sessionId?: string;
      externalTaskId?: string;
    },
  ): Promise<{ authorizationUrl: string }> {
    const target = this.deps.targets.get(targetId);
    if (!target) {
      throw new NotFoundError(
        `A2A OAuth target "${targetId}" is not configured`,
      );
    }

    const endpoints = await this.resolveEndpoints(target);
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = pkceChallengeOf(codeVerifier);
    const redirectAfter = sanitizeRelativePath(options?.redirectAfter);
    const expiresAt = new Date(this.now() + STATE_TTL_MS);

    await this.deps.store.saveState({
      state,
      userRef,
      targetId,
      codeVerifier,
      issuer: endpoints.issuer,
      authorizationUrl: endpoints.authorizationUrl,
      tokenUrl: endpoints.tokenUrl,
      ...(endpoints.revocationUrl
        ? { revocationUrl: endpoints.revocationUrl }
        : {}),
      issSupported: endpoints.issSupported,
      redirectAfter,
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      ...(options?.externalTaskId
        ? { externalTaskId: options.externalTaskId }
        : {}),
      expiresAt,
    });

    const authUrl = new URL(endpoints.authorizationUrl);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', target.auth.clientId);
    authUrl.searchParams.set('redirect_uri', this.deps.oauth.redirectUri);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (endpoints.scopes.length > 0) {
      authUrl.searchParams.set('scope', endpoints.scopes.join(' '));
    }

    return { authorizationUrl: authUrl.toString() };
  }

  async handleCallback(
    query: {
      state?: string;
      code?: string;
      iss?: string;
      error?: string;
    },
    browserUserRef: string | undefined,
  ): Promise<{ redirectUrl: string }> {
    const baseUrl = this.deps.oauth.frontendReturnBaseUrl;
    const stateValue = query.state?.trim();
    if (!stateValue) {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, '/ai-chat', {
          a2aAuthError: 'invalid_state',
        }),
      };
    }

    const stateRecord = await this.deps.store.consumeState(
      stateValue,
      new Date(this.now()),
    );
    if (!stateRecord) {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, '/ai-chat', {
          a2aAuthError: 'invalid_state',
        }),
      };
    }

    // The tokens are stored for the user who started the flow, so only the
    // browser of that user may finish it.
    if (browserUserRef !== stateRecord.userRef) {
      this.deps.logger?.warn(
        `A2A OAuth callback rejected for target "${stateRecord.targetId}": not the browser of the user who started the sign-in`,
      );
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: 'user_mismatch',
        }),
      };
    }

    const target = this.deps.targets.get(stateRecord.targetId);
    if (!target) {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: 'unknown_target',
        }),
      };
    }

    if (query.error) {
      const safeError = /^[A-Za-z0-9_.-]{1,64}$/.test(query.error)
        ? query.error
        : 'access_denied';
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: safeError,
        }),
      };
    }

    const code = query.code?.trim();
    if (!code) {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: 'missing_code',
        }),
      };
    }

    // RFC 9207 issuer verification.
    const expectedIssuer = target.auth.expectedIssuer || stateRecord.issuer;
    const receivedIss = query.iss?.trim();
    if (receivedIss) {
      if (normalizeIssuer(receivedIss) !== normalizeIssuer(expectedIssuer)) {
        return {
          redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
            a2aAuthError: 'issuer_mismatch',
          }),
        };
      }
    } else if (stateRecord.issSupported) {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: 'issuer_mismatch',
        }),
      };
    }

    try {
      await this.assertSafeOAuthUrl(stateRecord.tokenUrl, target.auth);
      const safeFetch = this.safeFetchFor(target.auth);
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.deps.oauth.redirectUri,
        code_verifier: stateRecord.codeVerifier,
        client_id: target.auth.clientId,
        ...(target.auth.clientSecret
          ? { client_secret: target.auth.clientSecret }
          : {}),
      });
      const resp = await safeFetch(stateRecord.tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
        signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
      });
      if (!resp.ok) {
        await resp.arrayBuffer().catch(() => undefined);
        return {
          redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
            a2aAuthError: 'callback_failed',
          }),
        };
      }
      const parsed = (await resp.json()) as unknown;
      if (
        !isRecord(parsed) ||
        typeof parsed.access_token !== 'string' ||
        !parsed.access_token
      ) {
        return {
          redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
            a2aAuthError: 'callback_failed',
          }),
        };
      }
      const expiresIn =
        typeof parsed.expires_in === 'number' &&
        Number.isFinite(parsed.expires_in) &&
        parsed.expires_in > 0
          ? parsed.expires_in
          : undefined;
      const expiresAt = expiresIn
        ? new Date(this.now() + expiresIn * 1000)
        : undefined;
      const payload: StoredA2ATokenPayload = {
        accessToken: parsed.access_token,
        tokenType:
          typeof parsed.token_type === 'string' && parsed.token_type
            ? parsed.token_type
            : 'Bearer',
        ...(typeof parsed.refresh_token === 'string' && parsed.refresh_token
          ? { refreshToken: parsed.refresh_token }
          : {}),
        ...(typeof parsed.scope === 'string' && parsed.scope
          ? { scope: parsed.scope }
          : {}),
        tokenUrl: stateRecord.tokenUrl,
        ...(stateRecord.revocationUrl
          ? { revocationUrl: stateRecord.revocationUrl }
          : {}),
      };

      await this.deps.store.saveToken({
        userRef: stateRecord.userRef,
        targetId: stateRecord.targetId,
        issuer: expectedIssuer,
        tokens: payload,
        expiresAt,
        reauthRequired: false,
      });

      const returnParams: Record<string, string> = {
        a2aAuthConnected: stateRecord.targetId,
      };
      if (stateRecord.externalTaskId) {
        returnParams.a2aTaskId = stateRecord.externalTaskId;
      }
      return {
        redirectUrl: buildFrontendUrl(
          baseUrl,
          stateRecord.redirectAfter,
          returnParams,
        ),
      };
    } catch {
      return {
        redirectUrl: buildFrontendUrl(baseUrl, stateRecord.redirectAfter, {
          a2aAuthError: 'callback_failed',
        }),
      };
    }
  }

  async disconnect(targetId: string, userRef: string): Promise<void> {
    const target = this.deps.targets.get(targetId);
    if (!target) {
      throw new NotFoundError(
        `A2A OAuth target "${targetId}" is not configured`,
      );
    }
    const existing = await this.deps.store.getToken(userRef, targetId);
    if (existing) {
      const revocationUrl =
        existing.tokens.revocationUrl || target.auth.revocationUrl;
      const tokenToRevoke =
        existing.tokens.refreshToken || existing.tokens.accessToken;
      if (revocationUrl && tokenToRevoke) {
        try {
          await this.assertSafeOAuthUrl(revocationUrl, target.auth);
          const safeFetch = this.safeFetchFor(target.auth);
          const body = new URLSearchParams({
            token: tokenToRevoke,
            client_id: target.auth.clientId,
            ...(target.auth.clientSecret
              ? { client_secret: target.auth.clientSecret }
              : {}),
          });
          await safeFetch(revocationUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
            signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
          });
        } catch {
          this.deps.logger?.warn(
            `Best-effort A2A OAuth token revocation failed for target "${targetId}"`,
          );
        }
      }
      await this.deps.store.deleteToken(userRef, targetId);
    }
  }

  /**
   * Returns a valid personal access token for `(targetId, userRef)`, or
   * `undefined` when the user has not connected or requires re-authorization.
   * Proactively refreshes near-expiry tokens through the single-flight lock.
   */
  async getAccessToken(
    targetId: string,
    userRef: string,
    card?: AgentCard,
  ): Promise<string | undefined> {
    const target = this.deps.targets.get(targetId);
    if (!target) return undefined;
    const record = await this.deps.store.getToken(userRef, targetId);
    if (!record || record.reauthRequired) return undefined;
    if (
      target.auth.expectedIssuer &&
      normalizeIssuer(record.issuer) !==
        normalizeIssuer(target.auth.expectedIssuer)
    ) {
      await this.deps.store.markReauthRequired(userRef, targetId);
      return undefined;
    }

    const isExpiringSoon =
      record.expiresAt !== undefined &&
      record.expiresAt.getTime() <= this.now() + REFRESH_SKEW_MS;
    if (!isExpiringSoon) {
      return record.tokens.accessToken;
    }

    return this.refreshSingleFlight(
      target,
      userRef,
      record.tokens.accessToken,
      card,
    );
  }

  /**
   * Handles reactive HTTP 401 by refreshing the user's token through a
   * per-`(targetId, userRef)` single-flight lock with stale-token deduplication.
   */
  async refreshOnUnauthorized(
    targetId: string,
    userRef: string,
    failedAccessToken: string,
    card?: AgentCard,
  ): Promise<string | undefined> {
    const target = this.deps.targets.get(targetId);
    if (!target) return undefined;
    return this.refreshSingleFlight(target, userRef, failedAccessToken, card);
  }

  private async refreshSingleFlight(
    target: RegisteredA2AOAuthTarget,
    userRef: string,
    failedAccessToken: string,
    card?: AgentCard,
  ): Promise<string | undefined> {
    const lockKey = `${target.id}::${userRef}`;
    const existingFlight = this.inflightRefresh.get(lockKey);
    if (existingFlight) {
      return existingFlight;
    }

    const flight = this.doRefresh(
      target,
      userRef,
      failedAccessToken,
      card,
    ).finally(() => {
      if (this.inflightRefresh.get(lockKey) === flight) {
        this.inflightRefresh.delete(lockKey);
      }
    });
    this.inflightRefresh.set(lockKey, flight);
    return flight;
  }

  private async doRefresh(
    target: RegisteredA2AOAuthTarget,
    userRef: string,
    failedAccessToken: string,
    card?: AgentCard,
  ): Promise<string | undefined> {
    const current = await this.deps.store.getToken(userRef, target.id);
    if (!current || current.reauthRequired) return undefined;

    // Stale-token deduplication: another request already rotated the token!
    if (
      current.tokens.accessToken &&
      current.tokens.accessToken !== failedAccessToken &&
      (!current.expiresAt ||
        current.expiresAt.getTime() > this.now() + REFRESH_SKEW_MS)
    ) {
      return current.tokens.accessToken;
    }

    const refreshToken = current.tokens.refreshToken;
    if (!refreshToken) {
      await this.deps.store.markReauthRequired(userRef, target.id);
      return undefined;
    }

    let tokenUrl = current.tokens.tokenUrl || target.auth.tokenUrl;
    if (!tokenUrl) {
      try {
        const endpoints = await this.resolveEndpoints(target, card);
        tokenUrl = endpoints.tokenUrl;
      } catch {
        await this.deps.store.markReauthRequired(userRef, target.id);
        return undefined;
      }
    }

    try {
      await this.assertSafeOAuthUrl(tokenUrl, target.auth);
      const safeFetch = this.safeFetchFor(target.auth);
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: target.auth.clientId,
        ...(target.auth.clientSecret
          ? { client_secret: target.auth.clientSecret }
          : {}),
      });
      const resp = await safeFetch(tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
        signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
      });
      if (!resp.ok) {
        await resp.arrayBuffer().catch(() => undefined);
        await this.deps.store.markReauthRequired(userRef, target.id);
        return undefined;
      }
      const parsed = (await resp.json()) as unknown;
      if (
        !isRecord(parsed) ||
        typeof parsed.access_token !== 'string' ||
        !parsed.access_token
      ) {
        await this.deps.store.markReauthRequired(userRef, target.id);
        return undefined;
      }
      const expiresIn =
        typeof parsed.expires_in === 'number' &&
        Number.isFinite(parsed.expires_in) &&
        parsed.expires_in > 0
          ? parsed.expires_in
          : undefined;
      const nextScope =
        typeof parsed.scope === 'string' && parsed.scope
          ? parsed.scope
          : current.tokens.scope;
      const nextRecord: StoredA2ATokenRecord = {
        userRef,
        targetId: target.id,
        issuer: current.issuer,
        tokens: {
          accessToken: parsed.access_token,
          tokenType:
            typeof parsed.token_type === 'string' && parsed.token_type
              ? parsed.token_type
              : current.tokens.tokenType,
          refreshToken:
            typeof parsed.refresh_token === 'string' && parsed.refresh_token
              ? parsed.refresh_token
              : refreshToken,
          ...(nextScope ? { scope: nextScope } : {}),
          tokenUrl,
          ...(current.tokens.revocationUrl
            ? { revocationUrl: current.tokens.revocationUrl }
            : {}),
        },
        expiresAt: expiresIn
          ? new Date(this.now() + expiresIn * 1000)
          : current.expiresAt,
        reauthRequired: false,
      };
      await this.deps.store.saveToken(nextRecord);
      return nextRecord.tokens.accessToken;
    } catch {
      await this.deps.store.markReauthRequired(userRef, target.id);
      return undefined;
    }
  }
}

export function assertValidTargetId(targetId: string): string {
  const trimmed = targetId.trim();
  if (!trimmed || trimmed.length > 128) {
    throw new InputError('Invalid A2A target id');
  }
  return trimmed;
}
