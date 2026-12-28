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

export interface Config {
  aiChat?: {
    /** Configuration of A2A action targets and per-user OAuth 2.1 settings. */
    a2a?: {
      /**
       * Global settings for per-user A2A OAuth 2.1 (`auth.type: oauth2-user`).
       * Required whenever any A2A target or A2A agent uses `oauth2-user`.
       */
      oauth?: {
        /**
         * 32-byte encryption key (base64 or 64-char hex) used to encrypt
         * per-user A2A OAuth tokens at rest (AES-256-GCM). Required when any
         * A2A target or agent enables `auth.type: oauth2-user`.
         * @visibility secret
         */
        encryptionKey?: string;
        /**
         * Redirect URI registered with the OAuth authorization server.
         * Defaults to `<backend.baseUrl>/api/ai-chat/a2a/oauth/callback`.
         */
        redirectUri?: string;
        /**
         * Frontend base URL used to redirect users back to Backstage after the
         * A2A OAuth callback completes. Defaults to `app.baseUrl`.
         */
        frontendReturnBaseUrl?: string;
      };
      /**
       * Allowlisted A2A agents, keyed by target id. The `a2a:send-message`,
       * `a2a:get-task`, and `a2a:cancel-task` actions accept only these ids.
       */
      targets?: {
        [targetId: string]: {
          /**
           * Base URL or full Agent Card URL of the agent, for example
           * `https://agent.example.com`. Required.
           */
          agentCardUrl: string;
          /**
           * Agent Card path to use when `agentCardUrl` is a base URL. When
           * unset, the client's default well-known path is used.
           */
          agentCardPath?: string;
          /**
           * Authentication configuration sent to the agent. Unset by default
           * (no credentials). Supports static `bearer`/`apiKey`, M2M
           * `oauth2-client-credentials`, and per-user PKCE `oauth2-user`.
           * `oauth2-token-exchange` is refused at startup: Backstage Actions
           * cannot pass the IdP token of the user.
           */
          auth?: {
            /**
             * Credential type: `bearer`, `apiKey`, `oauth2-client-credentials`,
             * `oauth2-token-exchange`, or `oauth2-user`.
             */
            type:
              | 'bearer'
              | 'apiKey'
              | 'oauth2-client-credentials'
              | 'oauth2-token-exchange'
              | 'oauth2-user';
            /**
             * Bearer token. Required when `type` is `bearer`.
             * @visibility secret
             */
            token?: string;
            /**
             * API key. Required when `type` is `apiKey`.
             * @visibility secret
             */
            apiKey?: string;
            /**
             * Header that carries the API key when `type` is `apiKey`.
             * Defaults to `X-API-Key`.
             */
            headerName?: string;
            /**
             * OAuth 2.0 token endpoint URL. Required for
             * `oauth2-client-credentials`; optional override for
             * `oauth2-token-exchange` and `oauth2-user`.
             */
            tokenUrl?: string;
            /**
             * OAuth 2.0 authorization endpoint URL override for `oauth2-user`
             * (for split-horizon or static setups).
             */
            authorizationUrl?: string;
            /**
             * Optional RFC 7009 token revocation endpoint URL override for
             * `oauth2-user`.
             */
            revocationUrl?: string;
            /**
             * OAuth client id. Required for `oauth2-client-credentials` and
             * `oauth2-user`; optional override for `oauth2-token-exchange`.
             */
            clientId?: string;
            /**
             * OAuth client secret. Required for `oauth2-client-credentials`;
             * optional for `oauth2-token-exchange` and `oauth2-user`.
             * @visibility secret
             */
            clientSecret?: string;
            /**
             * Target audience for `oauth2-token-exchange` (required) or
             * `oauth2-client-credentials` (optional).
             */
            audience?: string;
            /**
             * Space-separated scope string for `oauth2-client-credentials` or
             * `oauth2-token-exchange`.
             */
            scope?: string;
            /**
             * Scope list requested during `oauth2-user` authorization (for
             * example Keycloak Client Scopes carrying Audience Mappers).
             */
            scopes?: string[];
            /**
             * Expected OAuth issuer URL verified against discovery metadata
             * and RFC 9207 callback `iss` in `oauth2-user` mode.
             */
            expectedIssuer?: string;
            /**
             * Seconds before expiry to proactively refresh
             * `oauth2-client-credentials` tokens. Defaults to `60`.
             */
            refreshSkewSeconds?: number;
            /**
             * Allow `http://` OAuth endpoints for `oauth2-user` (development
             * only). Defaults to `false`.
             */
            allowHttp?: boolean;
            /**
             * Allow loopback/private network OAuth endpoints for `oauth2-user`
             * (controlled internal/dev setups). Defaults to `false`.
             */
            allowPrivateNetwork?: boolean;
          };
          /**
           * Set to `false` to force synchronous `SendMessage` even when the
           * Agent Card advertises streaming. Defaults to `true`.
           */
          streaming?: boolean;
          /** Cache lifetime of the Agent Card in seconds. Defaults to `300`. */
          cardCacheTtlSeconds?: number;
          /**
           * Per-request timeout in seconds for `a2a:send-message`,
           * `a2a:get-task`, and `a2a:cancel-task`. Defaults to `30`.
           */
          timeoutSeconds?: number;
          /**
           * Total synchronous wait budget in seconds before handing off a
           * `WORKING`/`SUBMITTED` task. Defaults to `60`.
           */
          syncWaitSeconds?: number;
          /**
           * Optional async task source id used when handing off a long-running
           * task.
           */
          asyncTaskSource?: string;
          /**
           * Set to `true` to forward image attachments when the remote Agent
           * Card declares `image/*` in `defaultInputModes`. Defaults to
           * `false`.
           */
          images?: boolean;
          /** Allow `http:` endpoints in addition to `https:`. Defaults to `false`. */
          allowHttp?: boolean;
          /**
           * Allow loopback and private network endpoints. Defaults to `false`.
           */
          allowPrivateNetwork?: boolean;
          /**
           * URL template for a link to the task in the agent's own UI. The
           * `{taskId}` placeholder is replaced with the URL-encoded task id.
           * Unset by default (no link).
           */
          detailUrlTemplate?: string;
        };
      };
    };
  };
}
