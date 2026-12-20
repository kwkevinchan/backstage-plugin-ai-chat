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

import type { ServiceFactory } from '@backstage/backend-plugin-api';
import {
  rootHttpRouterServiceFactory,
  type RootHttpRouterFactoryOptions,
} from '@backstage/backend-defaults/rootHttpRouter';
import { readActionScopeGatewayConfig } from './config';
import {
  createActionScopeGatewayMiddleware,
  type ActionScopeGatewayMiddlewareOptions,
} from './middleware';

/**
 * Options for {@link createActionScopeGatewayRootHttpRouterServiceFactory}.
 *
 * @public
 */
export interface ActionScopeGatewayRootHttpRouterOptions
  extends RootHttpRouterFactoryOptions {
  /** Optional custom resolver override (useful in tests). */
  actionAttributesResolver?: ActionScopeGatewayMiddlewareOptions['actionAttributesResolver'];
}

/**
 * Creates a `coreServices.rootHttpRouter` service factory that installs the
 * action scope gateway middleware ahead of plugin routes while preserving
 * Backstage's default root HTTP router middleware stack.
 *
 * @public
 */
export function createActionScopeGatewayRootHttpRouterServiceFactory(
  options?: ActionScopeGatewayRootHttpRouterOptions,
): ServiceFactory {
  const { actionAttributesResolver, configure, ...rest } = options ?? {};
  return rootHttpRouterServiceFactory({
    ...rest,
    configure(ctx) {
      const gatewayConfig = readActionScopeGatewayConfig(ctx.config);
      const gatewayMiddleware = createActionScopeGatewayMiddleware({
        config: gatewayConfig,
        logger: ctx.logger.child({ component: 'action-scope-gateway' }),
        actionAttributesResolver,
      });
      ctx.app.use(gatewayMiddleware);
      if (configure) {
        configure(ctx);
      } else {
        ctx.applyDefaults();
      }
    },
  });
}

/**
 * Default `coreServices.rootHttpRouter` service factory installing the action
 * scope gateway middleware before plugin routes.
 *
 * Install in `packages/backend/src/index.ts`:
 * ```ts
 * backend.add(import('@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway'));
 * ```
 *
 * @public
 */
export const actionScopeGatewayRootHttpRouterServiceFactory: ServiceFactory =
  createActionScopeGatewayRootHttpRouterServiceFactory();
