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

import { createExtensionPoint } from '@backstage/backend-plugin-api';

/**
 * Extra per-user credentials injected into an MCP server call.
 *
 * Header and environment values override configured static values of the same
 * name. Values containing control characters or line breaks are ignored.
 *
 * @public
 */
export interface McpCredentialExtras {
  headers?: Record<string, string>;
  env?: Record<string, string>;
}

/**
 * Context passed to an {@link McpCredentialsProvider} when resolving per-user
 * credentials for an MCP server call.
 *
 * @public
 */
export interface McpCredentialsContext {
  /** Configured server id from `aiChat.mcpServers.<id>`. */
  readonly serverId: string;
  /** Backstage entity ref of the calling user (for example `user:default/alice`). */
  readonly userRef: string;
  /**
   * Identity-provider token forwarded on the current request, when available
   * (for example for OAuth 2.0 Token Exchange or Vault integration).
   */
  readonly idpToken?: string;
  /** Optional cancellation signal for the tool listing or invocation. */
  readonly signal?: AbortSignal;
}

/**
 * Resolves per-user credentials for one MCP server and user.
 *
 * Return `undefined` when no extra credentials apply. On servers marked as
 * personal (fail-closed), returning `undefined` or empty credentials blocks
 * the connection instead of falling back to static server configuration.
 *
 * @public
 */
export type McpCredentialsProvider = (
  ctx: McpCredentialsContext,
) => Promise<McpCredentialExtras | undefined> | McpCredentialExtras | undefined;

/**
 * Options for registering an {@link McpCredentialsProvider} through
 * {@link AiChatMcpCredentialsExtensionPoint}.
 *
 * @public
 */
export interface McpCredentialsProviderOptions {
  /**
   * Server ids that operate in strict personal (fail-closed) mode: startup
   * pre-connect is skipped and missing per-user credentials never fall back to
   * shared static `headers` or `env`.
   */
  personalServers?: readonly string[];
}

/**
 * Extension point through which a backend module supplies per-user MCP server
 * credentials (for example via Vault or non-interactive OAuth Token Exchange).
 *
 * @public
 */
export interface AiChatMcpCredentialsExtensionPoint {
  setCredentialsProvider(
    provider: McpCredentialsProvider,
    options?: McpCredentialsProviderOptions,
  ): void;
}

/**
 * Extension point for registering a custom per-user MCP credentials provider.
 *
 * @public
 */
export const aiChatMcpCredentialsExtensionPoint =
  createExtensionPoint<AiChatMcpCredentialsExtensionPoint>({
    id: 'ai-chat.mcp-credentials',
  });
