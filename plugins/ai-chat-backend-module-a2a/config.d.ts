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
    /** Configuration of the A2A action targets. */
    a2a?: {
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
           * Static credentials sent to the agent. The Backstage user token is
           * never forwarded. Unset by default (no credentials).
           */
          auth?: {
            /** Credential type: `bearer` or `apiKey`. */
            type: 'bearer' | 'apiKey';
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
