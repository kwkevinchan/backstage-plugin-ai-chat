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

import { AuthenticationError } from '@backstage/errors';
import {
  commonSignInResolvers,
  createSignInResolverFactory,
  type SignInInfo,
} from '@backstage/plugin-auth-node';
import type { KeycloakBearerResult } from './authenticator';

/**
 * Built-in sign-in resolvers for the `keycloak-bearer` proxy auth provider.
 *
 * @public
 */
export namespace keycloakBearerSignInResolvers {
  /**
   * Matches the Keycloak `preferred_username` JWT claim against a Catalog User
   * entity's `metadata.name`.
   */
  export const preferredUsernameMatchingUserEntityName =
    createSignInResolverFactory({
      create() {
        return async (info: SignInInfo<KeycloakBearerResult>, ctx) => {
          const username = info.result.claims.preferred_username;
          if (typeof username !== 'string' || !username.trim()) {
            throw new AuthenticationError(
              'Keycloak bearer token is missing a preferred_username claim',
            );
          }
          return ctx.signInWithCatalogUser({
            entityRef: { name: username.trim() },
          });
        };
      },
    });

  /**
   * Matches the JWT `email` profile claim against a Catalog User entity's
   * `spec.profile.email`.
   */
  export const emailMatchingUserEntityProfileEmail =
    commonSignInResolvers.emailMatchingUserEntityProfileEmail;

  /**
   * Matches the local part of the JWT `email` profile claim against a Catalog
   * User entity's `metadata.name`.
   */
  export const emailLocalPartMatchingUserEntityName =
    commonSignInResolvers.emailLocalPartMatchingUserEntityName;
}
