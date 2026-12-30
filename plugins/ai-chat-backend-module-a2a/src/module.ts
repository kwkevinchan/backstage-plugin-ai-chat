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

import {
  coreServices,
  createBackendModule,
  resolvePackagePath,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  aiChatHarnessExtensionPoint,
  aiChatTokenExchangeExtensionPoint,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { A2AAuthResolver } from './A2AAuthResolver';
import {
  A2AOAuthManager,
  type RegisteredA2AOAuthTarget,
} from './A2AOAuthManager';
import { createA2AClientResolver } from './a2aClient';
import { createA2AOAuthRouter } from './a2aOAuthRouter';
import { createA2AAgentRuntimeWithAuth } from './a2aRuntime';
import {
  readA2ATargetsFromConfig,
  registerA2AActionsWithAuth,
} from './actions';
import {
  readA2AAgentsFromConfig,
  readA2AOAuthConfig,
  type A2AOAuthUserAuthOptions,
  type A2ARuntimeOptions,
} from './config';
import {
  A2A_OAUTH_MIGRATIONS_TABLE,
  KnexA2AOAuthStore,
} from './KnexA2AOAuthStore';

function collectOAuthTargets(
  targets: Readonly<Record<string, A2ARuntimeOptions>>,
  agents: Readonly<Record<string, A2ARuntimeOptions>>,
): Map<string, RegisteredA2AOAuthTarget> {
  const map = new Map<string, RegisteredA2AOAuthTarget>();
  for (const [id, options] of Object.entries(targets)) {
    if (options.auth?.type === 'oauth2-user') {
      map.set(id, {
        id,
        options,
        auth: options.auth as A2AOAuthUserAuthOptions,
      });
    }
  }
  for (const [id, options] of Object.entries(agents)) {
    if (options.auth?.type === 'oauth2-user' && !map.has(id)) {
      map.set(id, {
        id,
        options,
        auth: options.auth as A2AOAuthUserAuthOptions,
      });
    }
  }
  return map;
}

/**
 * Backend module that registers the `a2a` external `AgentRuntime`, shared
 * enterprise authentication (`bearer`, `apiKey`, `oauth2-client-credentials`,
 * `oauth2-token-exchange`, and per-user `oauth2-user` with OAuth 2.1 routes),
 * and—when `aiChat.a2a.targets` is configured—the `a2a:send-message`,
 * `a2a:get-task`, and `a2a:cancel-task` Backstage Actions.
 *
 * @public
 */
export const aiChatA2AModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'a2a',
  register(env) {
    env.registerInit({
      deps: {
        harness: aiChatHarnessExtensionPoint,
        tokenExchange: aiChatTokenExchangeExtensionPoint,
        database: coreServices.database,
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        actionsRegistry: actionsRegistryServiceRef,
      },
      async init({
        harness,
        tokenExchange,
        database,
        httpRouter,
        httpAuth,
        logger,
        config,
        actionsRegistry,
      }) {
        const targets = readA2ATargetsFromConfig(config);
        const agents = readA2AAgentsFromConfig(config);
        const oauthTargets = collectOAuthTargets(targets, agents);
        const oauthConfig = readA2AOAuthConfig(config, {
          requireKey: oauthTargets.size > 0,
        });

        let oauthManager: A2AOAuthManager | undefined;
        const cardOnlyResolver = createA2AClientResolver({});

        if (oauthConfig && oauthTargets.size > 0) {
          const db = await database.getClient();
          const migrationsDir = resolvePackagePath(
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a',
            'migrations',
          );
          await db.migrate.latest({
            directory: migrationsDir,
            tableName: A2A_OAUTH_MIGRATIONS_TABLE,
          });
          const store = new KnexA2AOAuthStore(db, oauthConfig.encryptionKey);
          oauthManager = new A2AOAuthManager({
            oauth: oauthConfig,
            store,
            targets: oauthTargets,
            resolveAgentCard: options => cardOnlyResolver.resolveCard(options),
            logger,
          });
          httpRouter.addAuthPolicy({
            path: '/a2a/oauth/callback',
            allow: 'unauthenticated',
          });
          httpRouter.use(
            createA2AOAuthRouter({
              httpAuth,
              manager: oauthManager,
              requireOwnershipClaim:
                config.getOptionalBoolean(
                  'auth.omitIdentityTokenOwnershipClaim',
                ) === false,
            }),
          );
        }

        const authResolver = new A2AAuthResolver({
          tokenExchange: tokenExchange.getTokenExchangeHandle(),
          oauthManager,
        });

        harness.addAgentRuntime(
          createA2AAgentRuntimeWithAuth(
            {
              logger,
              targets,
            },
            authResolver,
          ),
        );
        if (Object.keys(targets).length > 0) {
          registerA2AActionsWithAuth(
            {
              actionsRegistry,
              targets,
              logger,
            },
            authResolver,
          );
        }
      },
    });
  },
});
