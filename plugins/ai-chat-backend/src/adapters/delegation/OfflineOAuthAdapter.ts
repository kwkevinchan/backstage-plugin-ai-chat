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
import type { DelegationOfflineAuthPort } from '../../application/ports/DelegationStore';
import {
  DelegationWorkflowError,
  type DelegationOfflineAuthConfig,
} from '../../domain';
import { sealOfflineRefreshTicket } from '../tokenExchange/jwe';

/**
 * Default adapter implementing cryptographic hashing, PKCE generation,
 * direct JWE ticket sealing, and OAuth 2.0 Authorization Code exchange.
 */
export class DefaultDelegationOfflineAuthAdapter
  implements DelegationOfflineAuthPort
{
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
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
    signal?: AbortSignal;
  }): Promise<{
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
  }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: input.offlineAuth.clientId,
      client_secret: input.offlineAuth.clientSecret,
      redirect_uri: input.offlineAuth.redirectUri,
      code: input.code,
      code_verifier: input.codeVerifier,
    });
    const timeout = AbortSignal.timeout(input.offlineAuth.timeoutMs);
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeout])
      : timeout;
    const response = await this.fetchImpl(input.offlineAuth.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: body.toString(),
      signal,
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
    };
    return {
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
    signal?: AbortSignal;
  }): Promise<void> {
    const revocationUrl = deriveRevocationUrl(input.offlineAuth.tokenUrl);
    if (!revocationUrl) return;
    const body = new URLSearchParams({
      token: input.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: input.offlineAuth.clientId,
      client_secret: input.offlineAuth.clientSecret,
    });
    const timeout = AbortSignal.timeout(input.offlineAuth.timeoutMs);
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeout])
      : timeout;
    const response = await this.fetchImpl(revocationUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal,
    });
    if (!response.ok) {
      throw new DelegationWorkflowError(
        `OAuth token revocation failed with HTTP ${response.status}`,
        502,
      );
    }
  }
}

function deriveRevocationUrl(tokenUrl: string): string | undefined {
  const trimmed = tokenUrl.replace(/\/+$/, '');
  if (!trimmed.endsWith('/token')) {
    return undefined;
  }
  return `${trimmed.slice(0, -'/token'.length)}/revoke`;
}
