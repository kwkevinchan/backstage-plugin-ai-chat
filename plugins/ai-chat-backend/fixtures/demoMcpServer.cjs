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

'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const {
  StdioServerTransport,
} = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');

async function main() {
  const server = new McpServer({ name: 'demo-stdio', version: '0.0.0' });
  server.registerTool(
    'echo',
    {
      description: 'Echoes text',
      inputSchema: { text: z.string() },
    },
    async args => ({
      content: [{ type: 'text', text: String(args.text ?? '') }],
    }),
  );
  server.registerTool(
    'env',
    { description: 'Reports whether a variable is set' },
    async () => ({
      content: [
        {
          type: 'text',
          text: process.env.MCP_SENTINEL ? 'present' : 'absent',
        },
      ],
    }),
  );
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  process.exitCode = 1;
});
