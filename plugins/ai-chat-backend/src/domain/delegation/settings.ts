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

/** Human-identity grant signing configuration for starting external delegation workflows. */
export type DelegationGrantConfig = {
  secret: string;
  audience: string;
  action: string;
  ttlSeconds: number;
};

/** OAuth 2.0 Authorization Code + PKCE offline token settings. */
export type DelegationOfflineAuthConfig = {
  enabled: boolean;
  authorizationUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** 32-byte key used for direct JWE (`A256GCM`) ticket sealing. */
  encryptionKey: Buffer;
  readScopes: string[];
  writeScopes: string[];
  ticketTtlSeconds: number;
  timeoutMs: number;
  frontendReturnBaseUrl?: string;
  /** Also revoke a refresh token that has no readable `typ`. */
  revokeOpaqueTokens?: boolean;
  /** Start no delegation without a confirmed offline token. */
  requireOfflineToken?: boolean;
};

/** Why the refresh token of a sign-in is not confirmed as an offline token. */
export type DelegationOfflineDegradedReason =
  | 'online_refresh_typ'
  | 'missing_offline_scope'
  | 'unknown_typ';
