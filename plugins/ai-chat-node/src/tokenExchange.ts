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

import { createExtensionPoint } from '@backstage/backend-plugin-api';

/**
 * Request parameters for RFC 8693 OAuth 2.0 Token Exchange executed through
 * `ai-chat-backend`.
 *
 * @public
 */
export interface AiChatTokenExchangeRequest {
  /** Target OAuth 2.0 `audience` requested from the authorization server. */
  audience: string;
  /**
   * Optional explicit token endpoint URL. Defaults to
   * `aiChat.tokenExchange.tokenUrl` configured on `ai-chat-backend`.
   */
  tokenUrl?: string;
  /**
   * Optional explicit exchange client id. Defaults to
   * `aiChat.tokenExchange.clientId` configured on `ai-chat-backend`.
   */
  clientId?: string;
  /**
   * Optional explicit exchange client secret. Defaults to
   * `aiChat.tokenExchange.clientSecret` configured on `ai-chat-backend`.
   */
  clientSecret?: string;
  /** Optional space-separated scope list requested during token exchange. */
  scope?: string;
  /**
   * Optional explicit subject token. When omitted, `ai-chat-backend` reads the
   * current request's IdP token from its request-scoped dispatch context.
   */
  subjectToken?: string;
  /** Optional timeout in milliseconds. Defaults to 10,000 ms. */
  timeoutMs?: number;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

/**
 * Result of an RFC 8693 token exchange.
 *
 * @public
 */
export interface AiChatTokenExchangeResult {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
}

/**
 * Lazy handle allowing backend modules (such as `module-a2a`) to perform
 * RFC 8693 Token Exchange using `ai-chat-backend`'s request-scoped IdP token
 * without receiving raw Backstage tokens by default.
 *
 * @public
 */
export interface AiChatTokenExchangeHandle {
  exchange(
    request: AiChatTokenExchangeRequest,
  ): Promise<AiChatTokenExchangeResult>;
}

/**
 * Extension point through which a backend module obtains an
 * {@link AiChatTokenExchangeHandle} backed by `ai-chat-backend`.
 *
 * @public
 */
export interface AiChatTokenExchangeExtensionPoint {
  getTokenExchangeHandle(): AiChatTokenExchangeHandle;
}

/**
 * Extension point exposing RFC 8693 token exchange to AI Chat backend modules.
 *
 * @public
 */
export const aiChatTokenExchangeExtensionPoint =
  createExtensionPoint<AiChatTokenExchangeExtensionPoint>({
    id: 'ai-chat.token-exchange',
  });
