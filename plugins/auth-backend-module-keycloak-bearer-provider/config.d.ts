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
  auth?: {
    providers?: {
      /**
       * Configuration for the optional Keycloak Bearer proxy auth provider.
       */
      'keycloak-bearer'?: {
        /**
         * Expected Keycloak realm issuer URL (e.g.
         * `https://keycloak.example.com/realms/my-realm`).
         */
        issuer: string;
        /**
         * Required expected JWT `aud` claim. Restrict this to the dedicated
         * token-exchange target client so tokens issued for other clients
         * cannot be exchanged for a Backstage user token.
         */
        audience: string;
        /**
         * Required allowlist of Keycloak `azp` (authorized party) client IDs
         * permitted to present tokens to this provider. Prevents normal
         * browser login tokens (which may also carry `audience` via an
         * audience mapper) from being exchanged for a Backstage identity.
         */
        authorizedParties: string[];
        /**
         * Optional override for the Keycloak JWKS URL. Defaults to
         * `${issuer}/protocol/openid-connect/certs`.
         */
        jwksUri?: string;
        /**
         * Standard Backstage declarative sign-in resolver configuration.
         */
        signIn?: {
          resolvers: Array<{
            resolver:
              | 'emailMatchingUserEntityProfileEmail'
              | 'emailLocalPartMatchingUserEntityName'
              | 'preferredUsernameMatchingUserEntityName';
          }>;
        };
      };
    };
  };
}
