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

import type {
  PermissionsRegistryService,
  PermissionsService,
} from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import { aiChatDelegationAutoApprovePermission } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { PermissionAccessControl } from '../adapters/backstage/PermissionAccessControl';
import { registerSessionAccess } from '../adapters/backstage/sessionAccess';
import { registerToolsetAccess } from '../adapters/backstage/toolsetAccess';
import type {
  AgentCatalog,
  SessionRepository,
  ShareRepository,
} from '../application/ports';
import type { AiChatConfig } from '../config';

/** Registers the permissions of the plugin and answers their questions. */
export function wireAccess(deps: {
  config: Config;
  aiChat: AiChatConfig;
  permissions: PermissionsService;
  permissionsRegistry: PermissionsRegistryService;
  sessions: SessionRepository;
  shares: ShareRepository;
  agents: AgentCatalog;
}): PermissionAccessControl {
  const { config, permissions, permissionsRegistry, sessions, shares } = deps;
  if (deps.aiChat.delegation.enabled) {
    permissionsRegistry.addPermissions([aiChatDelegationAutoApprovePermission]);
  }
  const authorizer = registerSessionAccess(permissionsRegistry, {
    sessions,
    shares,
  });
  return new PermissionAccessControl({
    permissions,
    authorizer,
    toolsetAuthorizer: registerToolsetAccess(permissionsRegistry, {
      agents: deps.agents,
    }),
    permissionsEnabled:
      config.getOptionalBoolean('permission.enabled') ?? false,
  });
}
