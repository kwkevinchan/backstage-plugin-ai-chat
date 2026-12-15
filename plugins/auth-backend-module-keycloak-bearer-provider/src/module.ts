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

import { createBackendModule } from '@backstage/backend-plugin-api';
import {
  authProvidersExtensionPoint,
  createProxyAuthProviderFactory,
} from '@backstage/plugin-auth-node';
import { keycloakBearerAuthenticator } from './authenticator';
import { keycloakBearerSignInResolvers } from './resolvers';

/**
 * Optional Backstage auth backend module that registers the `keycloak-bearer`
 * proxy auth provider, exchanging a verified Keycloak Bearer JWT (checked via
 * JWKS signature, `issuer`, and dedicated `audience`) for a Backstage user
 * identity token via `GET /api/auth/keycloak-bearer/refresh`.
 *
 * @public
 */
export const authModuleKeycloakBearerProvider = createBackendModule({
  pluginId: 'auth',
  moduleId: 'keycloak-bearer-provider',
  register(reg) {
    reg.registerInit({
      deps: {
        providers: authProvidersExtensionPoint,
      },
      async init({ providers }) {
        providers.registerProvider({
          providerId: 'keycloak-bearer',
          factory: createProxyAuthProviderFactory({
            authenticator: keycloakBearerAuthenticator,
            signInResolverFactories: {
              ...keycloakBearerSignInResolvers,
            },
          }),
        });
      },
    });
  },
});
