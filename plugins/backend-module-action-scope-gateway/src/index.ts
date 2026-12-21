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

/**
 * Root HTTP router scope gateway middleware for Backstage Actions Invoke APIs
 * (v1 and v2) and MCP Actions (`@backstage/plugin-mcp-actions-backend`).
 *
 * @packageDocumentation
 */

export {
  actionScopeGatewayRootHttpRouterServiceFactory as default,
  actionScopeGatewayRootHttpRouterServiceFactory,
  createActionScopeGatewayRootHttpRouterServiceFactory,
  type ActionScopeGatewayRootHttpRouterOptions,
} from './serviceFactory';
export {
  createActionScopeGatewayMiddleware,
  type ActionScopeGatewayMiddlewareOptions,
} from './middleware';
export {
  readActionScopeGatewayConfig,
  DEFAULT_ACTION_SCOPES,
  type ActionScopeCategory,
  type ActionScopeGatewayConfig,
  type ActionScopeMapping,
} from './config';
export {
  classifyActionAttributes,
  type ActionAttributesResolver,
  type ActionLookupResult,
  type DeclaredActionAttributes,
} from './actionAttributes';
