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

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import exampleModule from '@kwkevinchan/backstage-plugin-ai-chat-backend-module-example';
import {
  aiChatHarnessExtensionPoint,
  aiChatMcpCredentialsExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
  type AiChatModelsHandle,
  type AiChatRunItems,
  type McpCredentialsContext,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import request from 'supertest';
import { TITLE_PROMPT_MARK } from './application';
import {
  parseSse,
  readMessage,
} from './adapters/http/__testUtils__/uiMessageStream';
import {
  createDb,
  FakeActions,
  LlmServer,
  startLlmServer,
} from './__testUtils__';
import { aiChatPlugin } from './plugin';
import {
  alice,
  call,
  type ChatBackendArgs,
  startChatBackend,
  startConfigured,
  text,
} from './__testUtils__/aiChatPlugin';

describe('aiChatPlugin', () => {
  let llm: LlmServer;
  let answers: string[];
  let actions: FakeActions;

  afterEach(async () => {
    await llm?.close();
  });

  async function startBackend(...args: ChatBackendArgs) {
    answers = [];
    const started = await startChatBackend(() => answers, ...args);
    llm = started.llm;
    actions = started.actions;
    return started.server;
  }

  it('does not start when an agent in the configuration is not valid', async () => {
    await expect(
      startConfigured({
        aiChat: { agents: { 'bad id': { systemPrompt: 'x' } } },
      }),
    ).rejects.toThrow(/aiChat\.agents/);
  });

  it('does not start when a module registers the default agent that config also defines', async () => {
    const clash = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'clash',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addAgent({ id: 'default', systemPrompt: 'no' });
          },
        });
      },
    });
    await expect(
      startConfigured({
        aiChat: { agents: { default: { title: 'Configured' } } },
        features: [clash],
      }),
    ).rejects.toThrow(/already defined/);
  });

  it('does not start when a module registers the same agent twice', async () => {
    const twice = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'twice',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addAgent({ id: 'guide', systemPrompt: 'once' });
            harness.addAgent({ id: 'guide', systemPrompt: 'twice' });
          },
        });
      },
    });
    await expect(startConfigured({ features: [twice] })).rejects.toThrow(
      /already registered/,
    );
  });

  it('serves an agent registered by a backend module', async () => {
    const logger = mockServices.logger.mock();
    const { server, db } = await startConfigured({
      features: [exampleModule],
      logger,
    });
    try {
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('1 agent(s)'),
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('1 context provider(s)'),
      );
      const created = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({ agentId: 'guide' })
        .expect(201);
      expect(created.body.agentId).toBe('guide');
    } finally {
      await db.destroy();
    }
  });

  it('gives the model the built-in context providers, then the ones of the modules, and binds a session to an entity of the catalog (X-03, SE-02)', async () => {
    const oncall = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'oncall',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addContextProvider({
              id: 'oncall',
              provide: ctx =>
                `The run ${ctx.runId} of ${ctx.sessionEntityRef}.`,
            });
          },
        });
      },
    });
    const server = await startBackend(undefined, [
      exampleModule,
      oncall,
      catalogServiceMock.factory({
        entities: [
          {
            apiVersion: 'backstage.io/v1alpha1',
            kind: 'Component',
            metadata: { name: 'shop', namespace: 'default', title: 'Shop' },
            spec: { type: 'service', owner: 'group:default/team-a' },
          },
        ],
      }),
    ]);
    answers = [
      call('update_plan', {
        items: [{ text: 'Look at the shop', status: 'in_progress' }],
      }),
      text('Done.'),
    ];
    await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .send({ entityRef: 'component:default/gone' })
      .expect(400);
    const created = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .send({ entityRef: 'Component:shop' })
      .expect(201);
    expect(created.body.entityRef).toBe('component:default/shop');
    await request(server)
      .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'what is the shop?' })
      .expect(200);

    const conversations = llm.requests
      .map(
        r => (r.body.messages ?? []) as { role?: string; content?: string }[],
      )
      .filter(
        messages =>
          !String(
            messages.find(
              (message: { role?: string }) => message.role === 'system',
            )?.content,
          ).startsWith(TITLE_PROMPT_MARK),
      );
    const tailOf = (messages: { role?: string; content?: string }[]) =>
      [...messages]
        .reverse()
        .find(
          message =>
            message.role === 'user' && typeof message.content === 'string',
        )?.content ?? '';
    const last = tailOf(conversations[conversations.length - 1]);
    const at = (part: string) => last.indexOf(part);
    expect(
      at('Context from "user":\n> The signed-in user is "user:default/alice".'),
    ).toBeGreaterThan(0);
    expect(
      at(
        'Context from "entity":\n> The session is about "component:default/shop".',
      ),
    ).toBeGreaterThan(at('Context from "user":'));
    expect(last).toContain('>   "title": "Shop"');
    expect(at('Context from "plan":\n> The current plan')).toBeGreaterThan(
      at('Context from "entity":'),
    );
    expect(
      at(
        'Context from "docs-site":\n> The documentation of this organization is at https://example.com/docs.',
      ),
    ).toBeGreaterThan(at('Context from "plan":'));
    expect(at('Context from "oncall":\n> The run ')).toBeGreaterThan(
      at('Context from "docs-site":'),
    );
    expect(last).toContain('of component:default/shop.');
    expect(tailOf(conversations[0])).not.toContain('Context from "plan":');
    for (const messages of conversations) {
      const system = String(
        messages.find(message => message.role === 'system')?.content,
      );
      expect(system).not.toContain('Context from');
    }

    const listed = await request(server)
      .get('/api/ai-chat/sessions')
      .query({ entityRef: 'component:default/shop' })
      .set('Authorization', alice)
      .expect(200);
    expect(listed.body.items.map((s: { id: string }) => s.id)).toEqual([
      created.body.id,
    ]);
  });

  it('does not start when a module registers a context provider with a built-in id', async () => {
    const taken = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'taken',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addContextProvider({ id: 'plan', provide: () => 'x' });
          },
        });
      },
    });
    await expect(startConfigured({ features: [taken] })).rejects.toThrow(
      /context provider plan: the id is taken/,
    );
  });

  it('does not start when a module registers an unknown hook', async () => {
    const badHook = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'bad-hook',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addHook('nope' as never, (() => undefined) as never);
          },
        });
      },
    });
    await expect(startConfigured({ features: [badHook] })).rejects.toThrow(
      /unknown hook/,
    );
  });

  it('runs lifecycle hooks registered through aiChatHarnessExtensionPoint during HTTP runs', async () => {
    const events: string[] = [];
    let resolveOnRunEnd!: () => void;
    const onRunEndDone = new Promise<void>(resolve => {
      resolveOnRunEnd = resolve;
    });
    const hookModule = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'hooks',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addHook('beforeModelCall', ctx => {
              events.push(`beforeModelCall:step=${ctx.step}`);
            });
            harness.addHook('beforeToolCall', toolCall => {
              events.push(`beforeToolCall:${toolCall.toolId}`);
              return { action: 'continue' };
            });
            harness.addHook('afterToolCall', (toolCall, result) => {
              events.push(`afterToolCall:${toolCall.toolId}`);
              return {
                ...result,
                output: { masked: true },
              };
            });
            harness.addHook('onRunEnd', summary => {
              events.push(`onRunEnd:${summary.status}`);
              resolveOnRunEnd();
            });
          },
        });
      },
    });

    answers = [
      call('demo_list-things', {}),
      text('Final reply after masked tool'),
    ];
    actions = new FakeActions([
      {
        id: 'demo:list-things',
        readOnly: true,
        run: () => ({ things: ['sensitive'] }),
      },
    ]);
    llm = await startLlmServer(body => {
      const system = body.messages?.find(
        (m: { role?: string }) => m.role === 'system',
      )?.content;
      if (typeof system === 'string' && system.startsWith(TITLE_PROMPT_MARK)) {
        return { body: text('Hooked title') };
      }
      const next = answers.shift() ?? text('done');
      return { body: next };
    });

    const logger = mockServices.logger.mock();
    const db = await createDb();
    try {
      const { server } = await startTestBackend({
        features: [
          aiChatPlugin,
          hookModule,
          mockServices.rootConfig.factory({
            data: {
              aiChat: { llm: { baseUrl: llm.url, model: 'test-model' } },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          logger.factory,
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => actions,
          }),
        ],
      });

      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('4 hook(s)'),
      );
      const created = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({})
        .expect(201);

      const runRes = await request(server)
        .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
        .set('Authorization', alice)
        .send({ text: 'Run read tool', page: { path: '/ai-chat' } })
        .expect(200);

      await onRunEndDone;

      const uiMessage = await readMessage(await parseSse(runRes.text));
      expect(uiMessage.parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'tool-demo:list-things',
            state: 'output-available',
            output: { masked: true },
          }),
        ]),
      );
      expect(JSON.stringify(uiMessage)).not.toContain('sensitive');
      expect(events).toEqual([
        'beforeModelCall:step=1',
        'beforeToolCall:demo:list-things',
        'afterToolCall:demo:list-things',
        'beforeModelCall:step=2',
        'onRunEnd:completed',
      ]);
      // The title is written after the run ended; the database must outlive it.
      const deadline = Date.now() + 5000;
      for (;;) {
        const row = await db('sessions').where({ id: created.body.id }).first();
        if (row?.title === 'Hooked title') break;
        if (Date.now() > deadline) throw new Error('No title was written');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    } finally {
      await db.destroy();
    }
  });

  it('gives a module the items of a run through aiChatRunItemsExtensionPoint, only for the owner of the session', async () => {
    let seenByOwner: AiChatRunItems | undefined;
    let seenByOther: AiChatRunItems | undefined | 'unset' = 'unset';
    let resolveRead!: () => void;
    const read = new Promise<void>(resolve => {
      resolveRead = resolve;
    });
    const readerModule = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'run-items',
      register(env) {
        env.registerInit({
          deps: {
            harness: aiChatHarnessExtensionPoint,
            runItems: aiChatRunItemsExtensionPoint,
          },
          async init({ harness, runItems }) {
            // The module inits before the plugin opened its database; the
            // reader waits for it.
            const reader = runItems.getRunItemsReader();
            harness.addHook('onRunEnd', async summary => {
              seenByOwner = await reader.readRunItems({
                runId: summary.runId,
                userRef: summary.userRef,
              });
              seenByOther = await reader.readRunItems({
                runId: summary.runId,
                userRef: 'user:default/mallory',
              });
              resolveRead();
            });
          },
        });
      },
    });
    const server = await startBackend(undefined, [readerModule]);
    answers = [text('The answer')];
    const created = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .send({})
      .expect(201);
    await request(server)
      .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'Remember this question', page: { path: '/ai-chat' } })
      .expect(200);
    await read;

    expect(seenByOwner?.sessionId).toBe(created.body.id);
    expect(seenByOwner?.items.map(item => item.kind)).toEqual([
      'user_message',
      'agent_message',
    ]);
    expect(seenByOwner?.items[0]).toMatchObject({
      kind: 'user_message',
      text: 'Remember this question',
    });
    expect(seenByOther).toBeUndefined();
  });

  it('exposes managed LLM and embedding clients through aiChatModelsExtensionPoint with OAuth2, custom fetch, and addEmbeddingProvider', async () => {
    const observedHeaders: Array<{ url: string; auth: string | null }> = [];
    const customFetch = jest.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        observedHeaders.push({ url, auth: headers.get('authorization') });
        if (url === 'https://auth.example.com/oauth/token') {
          return new Response(
            JSON.stringify({
              access_token: 'managed-oauth-token',
              expires_in: 300,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://llm.example.com/v1/chat/completions') {
          return new Response(text('Hello from managed OAuth2 LLM'), {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        if (url === 'https://embed.example.com/v1/embeddings') {
          return new Response(
            JSON.stringify({
              data: [{ index: 0, embedding: [0.25, 0.5, 0.75] }],
              usage: { prompt_tokens: 2 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    ) as unknown as typeof fetch;

    let capturedHandle: AiChatModelsHandle | undefined;
    const customEmbedFactory = jest.fn(settings => ({
      dimensions: settings.dimensions,
      embed: async (texts: readonly string[]) =>
        texts.map(t => [t.length, settings.dimensions, 1]),
    }));

    const consumerModule = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'managed-models-consumer',
      register(env) {
        env.registerInit({
          deps: {
            harness: aiChatHarnessExtensionPoint,
            models: aiChatModelsExtensionPoint,
          },
          async init({ harness, models }) {
            harness.setModelFetch(customFetch);
            harness.addEmbeddingProvider('corp-embed', customEmbedFactory);
            harness.addModelClient('module-mock', {
              capabilities: { parallelToolCalls: false, images: false },
              async *stream() {
                yield { type: 'text', text: 'From module client' };
              },
            });
            capturedHandle = models.getModelsHandle();
          },
        });
      },
    });

    const db = await createDb();
    let backend: Awaited<ReturnType<typeof startTestBackend>> | undefined;
    try {
      backend = await startTestBackend({
        features: [
          aiChatPlugin,
          consumerModule,
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: {
                  baseUrl: 'https://llm.example.com/v1',
                  model: 'oauth-chat',
                  auth: {
                    type: 'oauth2-client-credentials',
                    tokenUrl: 'https://auth.example.com/oauth/token',
                    clientId: 'chat-client',
                    clientSecret: 'chat-secret',
                  },
                },
                embedding: {
                  baseUrl: 'https://embed.example.com/v1',
                  model: 'oauth-embed',
                  dimensions: 3,
                  auth: {
                    type: 'oauth2-client-credentials',
                    tokenUrl: 'https://auth.example.com/oauth/token',
                    clientId: 'embed-client',
                    clientSecret: 'embed-secret',
                  },
                },
                embeddings: {
                  corp: {
                    provider: 'corp-embed',
                    model: 'corp-v1',
                    dimensions: 3,
                  },
                },
              },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
        ],
      });

      expect(capturedHandle).toBeDefined();

      // Default managed LLM using OAuth2 + custom fetch
      const defaultResult = await capturedHandle!.generateText({
        system: 'Be concise.',
        prompt: 'Hi',
      });
      expect(defaultResult.text).toBe('Hello from managed OAuth2 LLM');

      // Module-registered ModelClient via addModelClient
      const moduleResult = await capturedHandle!.generateText({
        modelId: 'module-mock',
        prompt: 'Ping',
      });
      expect(moduleResult.text).toBe('From module client');

      // Default managed embedding using OAuth2 + custom fetch
      const defaultEmbed = await capturedHandle!.getEmbeddingClient();
      expect(defaultEmbed).toBeDefined();
      expect(defaultEmbed!.dimensions).toBe(3);
      await expect(defaultEmbed!.embed(['hello'])).resolves.toEqual([
        [0.25, 0.5, 0.75],
      ]);

      // Named embedding via custom addEmbeddingProvider
      const corpEmbed = await capturedHandle!.getEmbeddingClient('corp');
      expect(corpEmbed).toBeDefined();
      await expect(corpEmbed!.embed(['abcd'])).resolves.toEqual([[4, 3, 1]]);
      expect(customEmbedFactory).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'corp-v1',
          dimensions: 3,
          fetch: customFetch,
        }),
      );

      // Verify Bearer token was attached via OAuth2 on both LLM and embedding calls
      expect(observedHeaders).toEqual(
        expect.arrayContaining([
          {
            url: 'https://llm.example.com/v1/chat/completions',
            auth: 'Bearer managed-oauth-token',
          },
          {
            url: 'https://embed.example.com/v1/embeddings',
            auth: 'Bearer managed-oauth-token',
          },
        ]),
      );
    } finally {
      await backend?.stop();
      await db.destroy();
    }
  });

  it('forwards userRef and idpToken to aiChatMcpCredentialsExtensionPoint and skips pre-connect for personalServers', async () => {
    const observedContexts: McpCredentialsContext[] = [];
    const seenAuthHeaders: string[] = [];
    let serverHits = 0;

    const mcpHttp = createServer(async (req, res) => {
      serverHits += 1;
      if (typeof req.headers.authorization === 'string') {
        seenAuthHeaders.push(req.headers.authorization);
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      const mcp = new McpServer({ name: 'ext-mcp', version: '0.0.0' });
      mcp.registerTool('ping', { description: 'Pings server' }, async () => ({
        content: [{ type: 'text', text: 'pong' }],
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
    });
    await new Promise<void>(resolveListen => {
      mcpHttp.listen(0, '127.0.0.1', () => resolveListen());
    });
    const mcpPort = (mcpHttp.address() as AddressInfo).port;
    const mcpUrl = `http://127.0.0.1:${mcpPort}/mcp`;

    const mcpCredsModule = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'custom-mcp-credentials',
      register(env) {
        env.registerInit({
          deps: { mcpCreds: aiChatMcpCredentialsExtensionPoint },
          async init({ mcpCreds }) {
            mcpCreds.setCredentialsProvider(
              ctx => {
                observedContexts.push(ctx);
                if (!ctx.idpToken) return undefined;
                return {
                  headers: {
                    Authorization: `Bearer exchanged:${ctx.userRef}:${ctx.idpToken}`,
                  },
                };
              },
              { personalServers: ['corp'] },
            );
          },
        });
      },
    });

    const db = await createDb();
    let backend: Awaited<ReturnType<typeof startTestBackend>> | undefined;
    try {
      llm = await startLlmServer(() => ({ body: text('Done.') }));
      backend = await startTestBackend({
        features: [
          aiChatPlugin,
          mcpCredsModule,
          catalogServiceMock.factory(),
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: { baseUrl: llm.url, model: 'test-model' },
                mcpServers: {
                  corp: {
                    url: mcpUrl,
                    readOnlyTools: ['ping'],
                  },
                },
              },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
        ],
      });

      // Personal server must not pre-connect during plugin startup.
      await new Promise(resolveWait => setTimeout(resolveWait, 30));
      expect(serverHits).toBe(0);

      const created = await request(backend.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({})
        .expect(201);

      const res = await request(backend.server)
        .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
        .set('Authorization', alice)
        .set('AI-Chat-IdP-Token', 'idp-jwt-secret-123')
        .send({ text: 'Check corp tools' })
        .expect(200);
      const uiMessage = await readMessage(await parseSse(res.text));
      expect(JSON.stringify(uiMessage)).toContain('Done.');

      expect(observedContexts.length).toBeGreaterThanOrEqual(1);
      expect(observedContexts[0]).toMatchObject({
        serverId: 'corp',
        userRef: 'user:default/alice',
        idpToken: 'idp-jwt-secret-123',
      });
      expect(seenAuthHeaders).toContain(
        'Bearer exchanged:user:default/alice:idp-jwt-secret-123',
      );
    } finally {
      await backend?.stop();
      await db.destroy();
      await new Promise<void>(resolveClose =>
        mcpHttp.close(() => resolveClose()),
      );
    }
  });
});
