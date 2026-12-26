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

import type { ToolGateway } from '@kwkevinchan/ai-chat-harness';
import {
  ActionsToolGateway,
  type ActionsToolGatewayDeps,
} from '../adapters/backstage/ActionsToolGateway';
import type { AuditLog } from '../application/ports';
import type {
  McpCredentialExtras,
  McpCredentialsProvider,
} from '../adapters/mcp/mcpCredentials';
import { McpToolGateway } from '../adapters/mcp/McpToolGateway';
import { CompositeToolGateway } from '../adapters/tools/CompositeToolGateway';
import type { McpConfig } from '../config/mcp';
import type { ToolLoadingMissWarner } from '../adapters/tools/ToolLoadingMissWarner';

export type ToolGatewayHandle = {
  gateway: ToolGateway;
  /** Closes MCP clients. Does nothing when no MCP server is configured. */
  close: () => Promise<void>;
  /**
   * Closes the pooled MCP connection of one user for one configured server.
   * Does nothing when no matching MCP server or user connection is active.
   */
  closeForUser: (serverId: string, userRef: string) => Promise<void>;
};

/**
 * The actions gateway, or that gateway beside the configured MCP servers.
 * With no MCP servers the actions gateway is returned as itself, so a
 * deployment that sets none keeps the previous behaviour.
 */
export function createToolGateway(
  deps: ActionsToolGatewayDeps & {
    mcp: McpConfig;
    credentials?: McpCredentialsProvider;
    personalServers?: ReadonlySet<string> | ((serverId: string) => boolean);
    onUnauthorized?: (
      serverId: string,
      userRef: string,
      failedAccessToken: string | undefined,
    ) => Promise<McpCredentialExtras | undefined>;
    maxEndpoints?: number;
    endpointIdleMs?: number;
    audit?: AuditLog;
    toolLoadingWarner?: ToolLoadingMissWarner;
  },
): ToolGatewayHandle {
  const {
    mcp,
    credentials,
    personalServers,
    onUnauthorized,
    maxEndpoints,
    endpointIdleMs,
    audit,
    toolLoadingWarner,
    ...actionDeps
  } = deps;
  const actions = new ActionsToolGateway({
    ...actionDeps,
    ...(toolLoadingWarner && {
      onRawToolsListed: toolIds => toolLoadingWarner.reportActions(toolIds),
    }),
  });
  if (mcp.servers.length === 0) {
    return {
      gateway: actions,
      close: async () => {},
      closeForUser: async () => {},
    };
  }
  const external = new McpToolGateway({
    ...actionDeps,
    servers: mcp.servers,
    boundarySecret: mcp.boundarySecret,
    credentials,
    personalServers,
    onUnauthorized,
    maxEndpoints,
    endpointIdleMs,
    audit,
    ...(toolLoadingWarner && {
      onRawToolsListed: (toolIds, failedPrefixes) =>
        toolLoadingWarner.reportMcp(toolIds, failedPrefixes),
    }),
  });
  external.start();
  return {
    gateway: new CompositeToolGateway([actions, external], actionDeps.logger),
    close: () => external.close(),
    closeForUser: (serverId, userRef) =>
      external.closeForUser(serverId, userRef),
  };
}
