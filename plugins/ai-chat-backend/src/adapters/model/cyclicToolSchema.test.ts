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

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { Server as LowLevelServer } from '@modelcontextprotocol/sdk/server/index';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types';
import type {
  CallContext,
  JsonObject,
  ModelChunk,
  ModelInput,
  ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';
import type { StepModelInputView } from '../../application';
import { sseBody, startLlmServer, type LlmServer } from '../../__testUtils__';
import { toChatModelInputList } from '../http/presenters/modelInputs';
import { McpToolGateway } from '../mcp/McpToolGateway';
import { schemaHashOf } from '../tools/schemaHash';
import catalogInput from '../../domain/schemaForModelFixtures/catalog-input.json';
import catalogOutput from '../../domain/schemaForModelFixtures/catalog-output.json';
import searchInput from '../../domain/schemaForModelFixtures/search-input.json';
import searchOutput from '../../domain/schemaForModelFixtures/search-output.json';
import { schemaForModel } from '../../domain/schemaForModel';
import { AiSdkModelClient } from './AiSdkModelClient';
import { openaiCompatibleFactory } from './openaiCompatible';

const signal = new AbortController().signal;

const plainSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object' as const,
  properties: { name: { type: 'string' as const } },
};

function tool(
  id: string,
  inputSchema: JsonObject,
  description = id,
): ToolDescriptor {
  return {
    id,
    description,
    inputSchema,
    schemaHash: schemaHashOf(inputSchema),
    readOnly: true,
  };
}

const catalogTool = tool(
  'catalog:query-catalog-entities',
  catalogInput as unknown as JsonObject,
  'Query the catalog',
);
const searchTool = tool(
  'search:query',
  searchInput as unknown as JsonObject,
  'Search the catalog',
);
const plainTool = tool('demo:read', plainSchema, 'Read a record');

async function collect(stream: AsyncIterable<ModelChunk>) {
  const out: ModelChunk[] = [];
  for await (const part of stream) out.push(part);
  return out;
}

function parametersOf(
  body: {
    tools?: Array<{ function?: { name?: string; parameters?: unknown } }>;
  },
  name: string,
): unknown {
  const found = body.tools?.find(item => item.function?.name === name);
  return found?.function?.parameters;
}

function mentions(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some(item => mentions(item, key));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).some(
      ([name, nested]) => name === key || mentions(nested, key),
    );
  }
  return false;
}

describe('cyclic tool schemas sent to the model', () => {
  let server: LlmServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('rewrites cyclic schemas, leaves a schema without a cycle, and keeps the stored descriptor', async () => {
    const before = structuredClone(catalogTool.inputSchema);
    server = await startLlmServer(() => ({
      body: sseBody([{ choices: [{ index: 0, delta: { content: 'ok' } }] }]),
    }));
    const client = new AiSdkModelClient(
      openaiCompatibleFactory({
        model: 'test-model',
        baseUrl: server.url,
        apiKey: 'secret-key',
      }),
      { images: false, timeoutMs: 2000, reportUsage: true },
    );
    const input: ModelInput = {
      system: 'sys',
      tools: [catalogTool, searchTool, plainTool],
      messages: [{ role: 'user', content: 'hi' }],
    };
    await collect(client.stream(input, { signal, sessionId: 'session-1' }));

    const body = server.requests[0].body;
    const catalogSent = parametersOf(body, 'catalog_query-catalog-entities');
    const searchSent = parametersOf(body, 'search_query');
    const plainSent = parametersOf(body, 'demo_read');

    expect(catalogSent).toEqual(catalogOutput);
    expect(searchSent).toEqual(searchOutput);
    expect(mentions(catalogSent, '$ref')).toBe(false);
    expect(mentions(searchSent, '$ref')).toBe(false);
    expect(plainSent).toEqual({
      type: 'object',
      properties: { name: { type: 'string' } },
    });
    expect(plainSent).not.toHaveProperty('$schema');

    expect(catalogTool.schemaHash).toBe(
      schemaHashOf(catalogInput as unknown as JsonObject),
    );
    expect(catalogTool.inputSchema).toBe(catalogInput);
    expect(catalogTool.inputSchema).toEqual(before);
    expect(mentions(catalogTool.inputSchema, '$ref')).toBe(true);

    const view: StepModelInputView = {
      record: {
        step: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        system: 'sys',
        instructions: [],
        tools: input.tools,
        layout: {
          items: [],
          omitted: [],
          earlierOmitted: false,
          shortened: [],
          imagesLeftOut: [],
          images: false,
        },
      },
      input,
      shortenedOutputs: 0,
      imagesLeftOut: 0,
    };
    const shown = toChatModelInputList([view]).steps[0].tools;
    expect(shown.map(item => item.inputSchema)).toEqual([
      catalogSent,
      searchSent,
      {
        $schema: plainSchema.$schema,
        type: 'object',
        properties: { name: { type: 'string' } },
      },
    ]);
    expect(shown[2].inputSchema).toBe(plainTool.inputSchema);
  });
});

const credentials = mockCredentials.user('user:default/alice');
const ctx: CallContext = {
  sessionId: 'session-1',
  runId: 'run-1',
  principal: { userRef: 'user:default/alice', credentials },
};

const cyclicMcpSchema = {
  type: 'object' as const,
  properties: { child: { $ref: '#' } },
};

async function listen(server: Server): Promise<number> {
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return (server.address() as AddressInfo).port;
}

describe('an MCP tool with a cyclic input schema', () => {
  let http: Server | undefined;
  let model: LlmServer | undefined;

  afterEach(async () => {
    await model?.close();
    model = undefined;
    if (http) {
      await new Promise<void>(resolve => http?.close(() => resolve()));
      http = undefined;
    }
  });

  it('is rewritten by the same model client path as an action', async () => {
    http = createServer(async (req, res) => {
      try {
        if (req.method !== 'POST') {
          res.writeHead(405).end();
          return;
        }
        const mcp = new LowLevelServer(
          { name: 'cyclic', version: '0.0.0' },
          { capabilities: { tools: {} } },
        );
        mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: 'tree',
              description: 'A nested value',
              inputSchema: cyclicMcpSchema,
            },
          ],
        }));
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on('close', () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(req, res);
      } catch {
        if (!res.headersSent) res.writeHead(500).end();
        else res.end();
      }
    });
    const port = await listen(http);
    const gateway = new McpToolGateway({
      logger: mockServices.logger.mock(),
      enabledToolsets: async () => undefined,
      maxOutputChars: 1000,
      servers: [
        {
          id: 'demo',
          timeoutMs: 5000,
          prefix: 'demo',
          denyTools: [],
          readOnlyTools: ['tree'],
          untrustedResults: false,
          onToolChange: 'block',
          transport: {
            kind: 'http',
            url: `http://127.0.0.1:${port}/mcp`,
            headers: {},
          },
        },
      ],
      listCacheMs: 0,
      catalog: {
        toolsets: async () => [
          {
            id: 'default',
            actions: ['*'],
            exclude: [],
            default: true,
            egress: false,
          },
        ],
        policy: async () => ({}),
      },
    });

    const [listed] = await gateway.list(ctx);
    expect(listed.id).toBe('demo:tree');
    expect(listed.inputSchema).toEqual(cyclicMcpSchema);
    expect(mentions(listed.inputSchema, '$ref')).toBe(true);
    expect(listed.schemaHash).toBe(schemaHashOf(listed.inputSchema));
    const stored = listed.inputSchema;

    model = await startLlmServer(() => ({
      body: sseBody([{ choices: [{ index: 0, delta: { content: 'ok' } }] }]),
    }));
    const client = new AiSdkModelClient(
      openaiCompatibleFactory({
        model: 'test-model',
        baseUrl: model.url,
      }),
      { images: false, timeoutMs: 2000, reportUsage: false },
    );
    await collect(
      client.stream(
        {
          system: 'sys',
          tools: [listed],
          messages: [{ role: 'user', content: 'hi' }],
        },
        { signal, sessionId: 'session-1' },
      ),
    );
    await gateway.close();

    const sent = parametersOf(model.requests[0].body, 'demo_tree');
    expect(sent).toEqual(schemaForModel(cyclicMcpSchema));
    expect(mentions(sent, '$ref')).toBe(false);
    expect(listed.inputSchema).toBe(stored);
    expect(listed.inputSchema).toEqual(cyclicMcpSchema);
  });
});
