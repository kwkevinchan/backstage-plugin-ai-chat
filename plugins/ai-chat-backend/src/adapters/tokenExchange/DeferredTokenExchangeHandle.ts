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
  AiChatTokenExchangeHandle,
  AiChatTokenExchangeRequest,
  AiChatTokenExchangeResult,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { TokenExchangeConfig } from '../../config/tokenExchange';
import { dispatchAuth } from './context';
import { TokenExchangeError } from './exchange';

const DEFAULT_TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Lazy {@link AiChatTokenExchangeHandle} exposed via
 * `aiChatTokenExchangeExtensionPoint`. Uses `aiChat.tokenExchange` defaults
 * once `ai-chat-backend` finishes initializing, while allowing per-target
 * overrides (`tokenUrl`, `clientId`, `clientSecret`, `scope`) and reading the
 * caller's IdP token from `dispatchAuth` when `request.subjectToken` is unset.
 */
export class DeferredTokenExchangeHandle implements AiChatTokenExchangeHandle {
  private defaults?: TokenExchangeConfig;
  private fetchImpl: typeof fetch = fetch;

  setDefaults(
    defaults: TokenExchangeConfig,
    options?: { fetchImpl?: typeof fetch },
  ): void {
    this.defaults = defaults;
    if (options?.fetchImpl) {
      this.fetchImpl = options.fetchImpl;
    }
  }

  async exchange(
    request: AiChatTokenExchangeRequest,
  ): Promise<AiChatTokenExchangeResult> {
    const subjectToken =
      request.subjectToken?.trim() || dispatchAuth.current()?.idpToken?.trim();
    if (!subjectToken) {
      throw new TokenExchangeError(
        'Token exchange requires a user identity-provider token',
      );
    }

    const tokenUrl = request.tokenUrl?.trim() || this.defaults?.tokenUrl;
    const clientId = request.clientId?.trim() || this.defaults?.clientId;
    const clientSecret =
      request.clientSecret?.trim() || this.defaults?.clientSecret;
    const audience = request.audience.trim();
    if (!tokenUrl || !clientId || !clientSecret || !audience) {
      throw new TokenExchangeError(
        'Token exchange is missing tokenUrl, clientId, clientSecret, or audience',
      );
    }

    const timeoutMs =
      request.timeoutMs && request.timeoutMs > 0
        ? request.timeoutMs
        : this.defaults?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: subjectToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      audience,
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      client_id: clientId,
      client_secret: clientSecret,
      ...(request.scope?.trim() ? { scope: request.scope.trim() } : {}),
    });

    let response: Response;
    try {
      response = await this.fetchImpl(tokenUrl, {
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

    if (
      !isRecord(parsed) ||
      typeof parsed.access_token !== 'string' ||
      parsed.access_token.length === 0
    ) {
      throw new TokenExchangeError('Token exchange failed');
    }

    const result: AiChatTokenExchangeResult = {
      accessToken: parsed.access_token,
    };
    if (
      typeof parsed.refresh_token === 'string' &&
      parsed.refresh_token.length > 0
    ) {
      result.refreshToken = parsed.refresh_token;
    }
    if (
      typeof parsed.expires_in === 'number' &&
      Number.isFinite(parsed.expires_in)
    ) {
      result.expiresIn = parsed.expires_in;
    }
    return result;
  }
}
