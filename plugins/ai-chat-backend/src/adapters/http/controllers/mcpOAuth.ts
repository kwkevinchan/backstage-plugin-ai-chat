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

import { NotFoundError } from '@backstage/errors';
import type { Principal } from '../../../domain';
import type {
  CompleteMcpOAuthCallbackResult,
  McpOAuthManager,
  McpServerStatusView,
  StartMcpOAuthResult,
} from '../../mcp/McpOAuthManager';
import { startMcpOAuthBody } from '../schemas/mcpOAuth';
import { parse } from '../schemas/parse';

export type McpOAuthControllerService = Pick<
  McpOAuthManager,
  'listServersForUser' | 'startOAuth' | 'completeCallback' | 'disconnect'
>;

/**
 * HTTP controller for personal MCP OAuth 2.1 server status listing,
 * authorization start, callback completion, and disconnection.
 */
export class McpOAuthController {
  constructor(private readonly service?: McpOAuthControllerService) {}

  async listServers(
    principal: Principal,
  ): Promise<{ servers: McpServerStatusView[] }> {
    if (!this.service) return { servers: [] };
    const servers = await this.service.listServersForUser(principal.userRef);
    return { servers };
  }

  async startOAuth(
    principal: Principal,
    serverId: string,
    body: unknown,
  ): Promise<StartMcpOAuthResult> {
    const service = this.requireService();
    const { redirectAfter } = parse(startMcpOAuthBody, body ?? {});
    return service.startOAuth(serverId, principal.userRef, redirectAfter);
  }

  async completeCallback(
    query: {
      state?: unknown;
      code?: unknown;
      iss?: unknown;
      error?: unknown;
    },
    browserUserRef: string | undefined,
  ): Promise<CompleteMcpOAuthCallbackResult> {
    const service = this.requireService();
    return service.completeCallback(
      {
        state: typeof query.state === 'string' ? query.state : undefined,
        code: typeof query.code === 'string' ? query.code : undefined,
        iss: typeof query.iss === 'string' ? query.iss : undefined,
        error: typeof query.error === 'string' ? query.error : undefined,
      },
      browserUserRef,
    );
  }

  async disconnect(principal: Principal, serverId: string): Promise<void> {
    const service = this.requireService();
    await service.disconnect(serverId, principal.userRef);
  }

  private requireService(): McpOAuthControllerService {
    if (!this.service) {
      throw new NotFoundError('MCP OAuth is not configured');
    }
    return this.service;
  }
}
