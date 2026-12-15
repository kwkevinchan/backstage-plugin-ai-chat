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

import type {
  ExchangedTokens,
  TokenExchanger,
} from '../../application/dispatchContext';

export type { ExchangedTokens, TokenExchanger };

/**
 * Failure of a token exchange. The message is a status or a fixed sentence.
 * It never includes a token or a response body.
 */
export class TokenExchangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenExchangeError';
  }
}

/**
 * RFC 8693 token exchange against a Keycloak token endpoint, using the
 * exchange client's id and secret. `requested_token_type` asks for a refresh token, so the orchestrator can renew the access token.
 * Response bodies are not logged.
 */
export class KeycloakTokenExchange implements TokenExchanger {
  constructor(
    private readonly deps: {
      tokenUrl: string;
      clientId: string;
      clientSecret: string;
      audience: string;
      timeoutMs: number;
      fetchImpl?: typeof fetch;
    },
  ) {}

  async exchange(
    subjectToken: string,
    signal?: AbortSignal,
  ): Promise<ExchangedTokens> {
    const timeout = AbortSignal.timeout(this.deps.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: subjectToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      audience: this.deps.audience,
      requested_token_type: 'urn:ietf:params:oauth:token-type:refresh_token',
      client_id: this.deps.clientId,
      client_secret: this.deps.clientSecret,
    });
    let response: Response;
    try {
      response = await (this.deps.fetchImpl ?? fetch)(this.deps.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: combined,
      });
    } catch {
      throw new TokenExchangeError('Token exchange failed');
    }
    if (!response.ok) {
      await response.arrayBuffer().catch(() => undefined);
      throw new TokenExchangeError(
        `Token exchange failed (${response.status})`,
      );
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new TokenExchangeError('Token exchange failed');
    }
    if (!isRecord(parsed) || typeof parsed.access_token !== 'string') {
      throw new TokenExchangeError('Token exchange failed');
    }
    if (parsed.access_token.length === 0) {
      throw new TokenExchangeError('Token exchange failed');
    }
    const tokens: ExchangedTokens = { accessToken: parsed.access_token };
    if (
      typeof parsed.refresh_token === 'string' &&
      parsed.refresh_token.length > 0
    ) {
      tokens.refreshToken = parsed.refresh_token;
    }
    if (
      typeof parsed.expires_in === 'number' &&
      Number.isFinite(parsed.expires_in)
    ) {
      tokens.expiresIn = parsed.expires_in;
    }
    return tokens;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
