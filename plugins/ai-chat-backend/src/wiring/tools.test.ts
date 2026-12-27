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

import { mockServices } from '@backstage/backend-test-utils';
import { McpToolGateway } from '../adapters/mcp/McpToolGateway';
import { readMcpConfig } from '../config/mcp';
import { createToolGateway } from './tools';

jest.mock('../adapters/mcp/McpToolGateway');

describe('createToolGateway', () => {
  it('passes the connection pool settings to the MCP gateway', () => {
    const mcp = readMcpConfig(
      mockServices.rootConfig({
        data: {
          aiChat: {
            mcp: { maxEndpoints: 8, endpointIdleMs: 60_000 },
            mcpServers: { k8s: { url: 'https://mcp.example.com/mcp' } },
          },
        },
      }),
    );
    createToolGateway({
      actions: {} as never,
      catalog: {} as never,
      logger: mockServices.logger.mock(),
      enabledToolsets: () => [] as never,
      mcp,
      maxEndpoints: mcp.maxEndpoints,
      endpointIdleMs: mcp.endpointIdleMs,
    } as never);
    expect(McpToolGateway).toHaveBeenCalledWith(
      expect.objectContaining({ maxEndpoints: 8, endpointIdleMs: 60_000 }),
    );
  });
});
