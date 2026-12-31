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
import type { Logger } from '../../application/ports';
import type { DelegationOfflineAuthPort } from '../../application/ports/DelegationStore';
import {
  DelegationWorkflowError,
  type DelegationOfflineAuthConfig,
  type DelegationOfflineDegradedReason,
} from '../../domain';
import { sealOfflineRefreshTicket } from '../tokenExchange/jwe';

/**
 * Default adapter implementing cryptographic hashing, PKCE generation,
 * direct JWE ticket sealing, and OAuth 2.0 Authorization Code exchange.
 */
export class DefaultDelegationOfflineAuthAdapter
  implements DelegationOfflineAuthPort
{
  private readonly logger: Logger;
  private readonly fetchImpl: typeof fetch;

  constructor(logger: Logger, fetchImpl: typeof fetch = fetch) {
    this.logger = logger;
    this.fetchImpl = fetchImpl;
  }

  sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  createPkceChallenge(): {
    state: string;
    codeVerifier: string;
    codeChallenge: string;
  } {
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    return { state, codeVerifier, codeChallenge };
  }

  sealOfflineRefreshTicket(
    params: {
      workflowId: string;
      requestedBy: string;
      exp: number;
      trigger: 'user';
      refreshToken: string;
    },
    encryptionKey: Buffer,
  ): string {
    return sealOfflineRefreshTicket(params, encryptionKey);
  }

  async exchangeAuthorizationCode(input: {
    offlineAuth: DelegationOfflineAuthConfig;
    code: string;
    codeVerifier: string;
  }): Promise<{
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
    degradedReason?: DelegationOfflineDegradedReason;
  }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: input.offlineAuth.clientId,
      client_secret: input.offlineAuth.clientSecret,
      redirect_uri: input.offlineAuth.redirectUri,
      code: input.code,
      code_verifier: input.codeVerifier,
    });
    const response = await this.fetchImpl(input.offlineAuth.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(input.offlineAuth.timeoutMs),
    });
    if (!response.ok) {
      throw new DelegationWorkflowError(
        `OAuth token exchange failed with HTTP ${response.status}`,
        502,
      );
    }
    const json = (await response.json()) as {
      access_token?: unknown;
      refresh_token?: unknown;
      id_token?: unknown;
      scope?: unknown;
    };
    let degradedReason: DelegationOfflineDegradedReason | undefined;
    if (typeof json.refresh_token === 'string' && json.refresh_token) {
      const typ = readJwtTyp(json.refresh_token);
      degradedReason = readDegradedReason(typ, json.scope, input.offlineAuth);
      if (degradedReason) {
        const found =
          degradedReason === 'missing_offline_scope'
            ? `a scope without offline_access (refresh token typ '${
                typ ?? 'unknown'
              }')`
            : `a refresh token with typ '${typ ?? 'unknown'}', not 'Offline'`;
        const notRevoked = isRevocable(typ, input.offlineAuth)
          ? '.'
          : ', but this token is not revoked when it is cleaned up.';
        const outcome = input.offlineAuth.requireOfflineToken
          ? 'The delegation is not started, because requireOfflineToken is true.'
          : `The delegation continues${notRevoked}`;
        this.logger.warn(
          `Delegation sign-in returned ${found}. Check that the offline_access scope and role are in effect at the identity provider. ${outcome}`,
        );
      }
    }
    return {
      ...(degradedReason ? { degradedReason } : {}),
      ...(typeof json.access_token === 'string' && json.access_token
        ? { accessToken: json.access_token }
        : {}),
      ...(typeof json.refresh_token === 'string' && json.refresh_token
        ? { refreshToken: json.refresh_token }
        : {}),
      ...(typeof json.id_token === 'string' && json.id_token
        ? { idToken: json.id_token }
        : {}),
    };
  }

  async revokeRefreshToken(input: {
    offlineAuth: DelegationOfflineAuthConfig;
    refreshToken: string;
  }): Promise<void> {
    const revocationUrl = deriveRevocationUrl(input.offlineAuth.tokenUrl);
    if (!revocationUrl) return;
    // Revoking an online refresh token ends the browser SSO session of the
    // same client, so only an offline token is revoked, and a token without a
    // readable typ when revokeOpaqueTokens is set.
    const typ = readJwtTyp(input.refreshToken);
    if (!isRevocable(typ, input.offlineAuth)) {
      this.logger.warn(
        `OAuth token revocation skipped: refresh token typ is '${
          typ ?? 'unknown'
        }', not 'Offline'`,
      );
      return;
    }
    const body = new URLSearchParams({
      token: input.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: input.offlineAuth.clientId,
      client_secret: input.offlineAuth.clientSecret,
    });
    const response = await this.fetchImpl(revocationUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(input.offlineAuth.timeoutMs),
    });
    if (!response.ok) {
      throw new DelegationWorkflowError(
        `OAuth token revocation failed with HTTP ${response.status}`,
        502,
      );
    }
  }
}

/** `typ: "Refresh"` and any other readable `typ` except `Offline` never is. */
function isRevocable(
  typ: string | undefined,
  offlineAuth: DelegationOfflineAuthConfig,
): boolean {
  return (
    typ === 'Offline' ||
    (typ === undefined && offlineAuth.revokeOpaqueTokens === true)
  );
}

/** `scope` is the field of the token response; a response may leave it out. */
function readDegradedReason(
  typ: string | undefined,
  scope: unknown,
  offlineAuth: DelegationOfflineAuthConfig,
): DelegationOfflineDegradedReason | undefined {
  if (typ === 'Refresh') return 'online_refresh_typ';
  if (
    typeof scope === 'string' &&
    !scope.split(/\s+/).includes('offline_access')
  ) {
    return 'missing_offline_scope';
  }
  return isRevocable(typ, offlineAuth) ? undefined : 'unknown_typ';
}

/**
 * The `typ` claim of a JWT payload, read without verifying the signature;
 * `undefined` for anything but a 3-part JWT with a string `typ`.
 */
function readJwtTyp(token: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as { typ?: unknown } | null;
    return typeof payload?.typ === 'string' && payload.typ
      ? payload.typ
      : undefined;
  } catch {
    return undefined;
  }
}

function deriveRevocationUrl(tokenUrl: string): string | undefined {
  const trimmed = tokenUrl.replace(/\/+$/, '');
  if (!trimmed.endsWith('/token')) {
    return undefined;
  }
  return `${trimmed.slice(0, -'/token'.length)}/revoke`;
}
