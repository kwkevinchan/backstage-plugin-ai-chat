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

/** Optional OAuth client override (for dedicated sub-delegation clients). */
export type DelegationOAuthClient = {
  clientId: string;
  clientSecret: string;
  audience: string;
};

export type DelegationTokenResult = {
  accessToken: string;
  refreshToken?: string;
  /** Expiry of `accessToken` derived from JWT `exp` or `expires_in`. */
  accessExpiresAt?: Date;
  /** Non-secret Keycloak SSO session identifier (`sid` claim), if present. */
  sid?: string;
};

export type BackstageUserTokenResult = {
  token: string;
  userEntityRef?: string;
  expiresAt: Date;
};

export type DelegationTokenErrorCode =
  | 'invalid_grant'
  | 'unauthorized'
  | 'client_config_error'
  | 'http_error'
  | 'network_error'
  | 'malformed_response';

/**
 * Redacted error thrown by {@link DelegationTokenClient} or
 * {@link BackstageUserTokenClient}. Never carries raw tokens or upstream
 * response bodies.
 */
export class DelegationTokenError extends Error {
  readonly code: DelegationTokenErrorCode;
  readonly status?: number;
  /**
   * True when the authorization server explicitly rejected the grant (for
   * example `400 invalid_grant`, user logout, SSO Max expiry, or revocation),
   * meaning the delegation must be invalidated rather than retried.
   */
  readonly permanent: boolean;

  constructor(
    message: string,
    options: {
      code: DelegationTokenErrorCode;
      status?: number;
      permanent: boolean;
    },
  ) {
    super(message);
    this.name = 'DelegationTokenError';
    this.code = options.code;
    this.status = options.status;
    this.permanent = options.permanent;
  }
}

/** OAuth 2.0 Token Exchange, refresh, and RFC 7009 revocation client. */
export interface DelegationTokenClient {
  /** Default exchange client id configured for top-level delegations. */
  readonly defaultClientId: string;

  exchangeFromSubject(input: {
    subjectToken: string;
    client?: DelegationOAuthClient;
    scopes?: readonly string[];
    signal?: AbortSignal;
  }): Promise<DelegationTokenResult>;

  refresh(input: {
    refreshToken: string;
    client?: DelegationOAuthClient;
    signal?: AbortSignal;
  }): Promise<DelegationTokenResult>;

  revoke(input: {
    refreshToken: string;
    client?: DelegationOAuthClient;
    signal?: AbortSignal;
  }): Promise<void>;
}

/**
 * Exchanges a Keycloak access token for a real Backstage user token via the
 * cluster-internal `/api/auth/keycloak-bearer/refresh` endpoint.
 */
export interface BackstageUserTokenClient {
  exchangeForBackstageUserToken(input: {
    keycloakAccessToken: string;
    signal?: AbortSignal;
  }): Promise<BackstageUserTokenResult>;
}
