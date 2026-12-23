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

import {
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import {
  aiChatHarnessExtensionPoint,
  type ModelClient,
  type ModelInput,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { JsonObject } from '@backstage/types';
import request from 'supertest';
import { TITLE_PROMPT_MARK } from './application';
import { parseSse } from './adapters/http/__testUtils__/uiMessageStream';
import {
  createDb,
  FakeActions,
  LlmServer,
  sseBody,
  startLlmServer,
} from './__testUtils__';
import { aiChatPlugin } from './plugin';

const chunk = (delta: unknown) => ({ choices: [{ index: 0, delta }] });
const text = (content: string) => sseBody([chunk({ content }), chunk({})]);
const call = (name: string, args: unknown) =>
  sseBody([
    chunk({
      tool_calls: [
        {
          index: 0,
          id: 'call_1',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    }),
  ]);

const alice = mockCredentials.user.header('user:default/alice');
const bob = mockCredentials.user.header('user:default/bob');

/** A model server that answers every call, titles included, with `answer`. */
function answering(answer: () => string) {
  return (body: any) => {
    const system = body.messages?.find((m: any) => m.role === 'system');
    return String(system?.content).startsWith(TITLE_PROMPT_MARK)
      ? { body: text('A title') }
      : { body: answer() };
  };
}

/** A module that adds the model client `echo` and the agent `helper` on it. */
function echoModule(seen: ModelInput[]) {
  const client: ModelClient = {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream(input) {
      seen.push(input);
      yield { type: 'text', text: 'from echo' };
    },
  };
  return createBackendModule({
    pluginId: 'ai-chat',
    moduleId: 'echo',
    register(env) {
      env.registerInit({
        deps: { harness: aiChatHarnessExtensionPoint },
        async init({ harness }) {
          harness.addModelClient('echo', client);
          harness.addAgent({
            id: 'helper',
            systemPrompt: 'You help.',
            model: 'echo',
          });
        },
      });
    },
  });
}

describe('aiChatPlugin: models and limits (P3-07)', () => {
  const servers: LlmServer[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) await server.close();
  });

  async function start(options: {
    aiChat: JsonObject;
    features?: Parameters<typeof startTestBackend>[0]['features'];
  }) {
    const db = await createDb();
    try {
      const started = await startTestBackend({
        features: [
          aiChatPlugin,
          ...(options.features ?? []),
          mockServices.rootConfig.factory({
            data: { aiChat: options.aiChat },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () =>
              new FakeActions([
                {
                  id: 'demo:list-things',
                  readOnly: true,
                  run: () => ({ things: [1] }),
                },
                { id: 'demo:change-thing', destructive: true },
              ]),
          }),
        ],
      });
      // Stops the backend before its database goes: a run that ended may still
      // be naming its session.
      const close = async () => {
        await started.stop();
        await db.destroy();
      };
      return { server: started.server, close };
    } catch (error) {
      await db.destroy();
      throw error;
    }
  }

  async function llmServer(answer: () => string) {
    const server = await startLlmServer(answering(answer));
    servers.push(server);
    return server;
  }

  async function send(server: any, agentId: string | undefined, user = alice) {
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', user)
      .send(agentId ? { agentId } : {})
      .expect(201);
    return request(server)
      .post(`/api/ai-chat/sessions/${body.id}/runs`)
      .set('Authorization', user)
      .send({ text: 'hi' });
  }

  it('sends the run of an agent to the model it names: a model of aiChat.models, a client of a module, or default', async () => {
    const main = await llmServer(() => text('from default'));
    const small = await llmServer(() => text('from small'));
    const seen: ModelInput[] = [];
    const { server, close } = await start({
      aiChat: {
        llm: { baseUrl: main.url, model: 'main-model' },
        models: {
          small: {
            baseUrl: small.url,
            model: 'small-model',
            parallelToolCalls: true,
          },
        },
        agents: { sre: { systemPrompt: 'You help.', model: 'small' } },
      },
      features: [echoModule(seen)],
    });
    try {
      const sre = await send(server, 'sre');
      expect(sre.status).toBe(200);
      expect(sre.text).toContain('from small');
      const fromSmall = small.requests.filter(
        r => !String(r.body.messages[0].content).startsWith(TITLE_PROMPT_MARK),
      );
      expect(fromSmall[0].body).toMatchObject({
        model: 'small-model',
        parallel_tool_calls: true,
      });

      const helper = await send(server, 'helper');
      expect(helper.text).toContain('from echo');
      expect(seen.length).toBeGreaterThanOrEqual(1);

      const plain = await send(server, undefined);
      expect(plain.text).toContain('from default');
      const fromMain = main.requests.filter(
        r => !String(r.body.messages[0].content).startsWith(TITLE_PROMPT_MARK),
      );
      expect(fromMain).toHaveLength(1);
      expect(fromMain[0].body.model).toBe('main-model');
      expect(fromMain[0].body.parallel_tool_calls).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('does not start when provider names a factory that is not registered', async () => {
    await expect(
      start({
        aiChat: {
          llm: {
            baseUrl: 'http://127.0.0.1:9',
            model: 'm',
            provider: 'amazon-bedrock',
          },
        },
      }),
    ).rejects.toThrow('unknown provider amazon-bedrock');
  });

  it('starts with built-in openai, anthropic, azure and google providers mixed across aiChat.llm and aiChat.models', async () => {
    const compat = await llmServer(() => text('from compat'));
    const { server, close } = await start({
      aiChat: {
        llm: {
          baseUrl: compat.url,
          model: 'compat-model',
        },
        models: {
          gpt: {
            provider: 'openai',
            model: 'gpt-5-mini',
            apiKey: 'test-openai-key',
          },
          claude: {
            provider: 'anthropic',
            model: 'claude-sonnet-4-5',
            apiKey: 'test-anthropic-key',
          },
          az: {
            provider: 'azure',
            model: 'gpt-4o-deployment',
            baseUrl: 'https://example-resource.openai.azure.com/openai',
            apiKey: 'test-azure-key',
          },
          gemini: {
            provider: 'google',
            model: 'gemini-2.5-flash',
            apiKey: 'test-google-key',
          },
        },
      },
    });
    try {
      const configRes = await request(server)
        .get('/api/ai-chat/input-config')
        .set('Authorization', alice)
        .expect(200);
      expect(configRes.body.models.map((m: { id: string }) => m.id)).toEqual([
        'default',
        'gpt',
        'claude',
        'az',
        'gemini',
      ]);
      const reply = await send(server, undefined);
      expect(reply.status).toBe(200);
      expect(reply.text).toContain('from compat');
    } finally {
      await close();
    }
  });

  it('does not start when built-in azure provider omits baseUrl', async () => {
    await expect(
      start({
        aiChat: {
          llm: {
            provider: 'azure',
            model: 'gpt-4o-deployment',
            apiKey: 'test-azure-key',
          },
        },
      }),
    ).rejects.toThrow(/azure models need aiChat\.llm\.baseUrl/);
  });

  it('does not start when a module tries to register a built-in provider name', async () => {
    const clash = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'clash-anthropic',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addModelProvider('anthropic', () => ({}));
          },
        });
      },
    });
    await expect(
      start({
        aiChat: {
          llm: {
            provider: 'openai',
            model: 'gpt-5-mini',
          },
        },
        features: [clash],
      }),
    ).rejects.toThrow(
      'model provider anthropic is a built-in provider; use another name',
    );
  });

  it('uses a language model from addModelProvider when provider is set', async () => {
    const seen: unknown[] = [];
    const module = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'provider-echo',
      register(env) {
        env.registerInit({
          deps: { harness: aiChatHarnessExtensionPoint },
          async init({ harness }) {
            harness.addModelProvider('echo-lm', () => {
              return new MockLanguageModelV4({
                doStream: (async options => {
                  seen.push(options.prompt);
                  return {
                    stream: convertArrayToReadableStream([
                      { type: 'stream-start', warnings: [] },
                      { type: 'text-start', id: 't' },
                      { type: 'text-delta', id: 't', delta: 'from provider' },
                      { type: 'text-end', id: 't' },
                      {
                        type: 'finish',
                        finishReason: { unified: 'stop', raw: 'stop' },
                        usage: {
                          inputTokens: {
                            total: 1,
                            noCache: undefined,
                            cacheRead: undefined,
                            cacheWrite: undefined,
                          },
                          outputTokens: {
                            total: 1,
                            text: undefined,
                            reasoning: undefined,
                          },
                        },
                      },
                    ]),
                  };
                }) as MockLanguageModelV4['doStream'],
              });
            });
          },
        });
      },
    });
    const { server, close } = await start({
      aiChat: {
        llm: {
          baseUrl: 'http://127.0.0.1:9/v1',
          model: 'm',
          provider: 'echo-lm',
        },
      },
      features: [module],
    });
    try {
      const res = await send(server, undefined);
      expect(res.status).toBe(200);
      expect(seen.length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  it('does not start when a module adds a model client with an id of the configuration', async () => {
    const llm = { baseUrl: 'http://127.0.0.1:9', model: 'm' };
    const clash = (id: string) =>
      createBackendModule({
        pluginId: 'ai-chat',
        moduleId: `clash-${id}`,
        register(env) {
          env.registerInit({
            deps: { harness: aiChatHarnessExtensionPoint },
            async init({ harness }) {
              harness.addModelClient(id, {
                capabilities: { parallelToolCalls: false, images: false },
                async *stream() {},
              });
            },
          });
        },
      });
    await expect(
      start({ aiChat: { llm }, features: [clash('default')] }),
    ).rejects.toThrow(
      'model client default is already defined in the configuration',
    );
    await expect(
      start({
        aiChat: { llm, models: { small: llm } },
        features: [clash('small')],
      }),
    ).rejects.toThrow(
      'model client small is already defined in the configuration',
    );
  });

  it('does not start when an agent names a model that does not exist', async () => {
    await expect(
      start({
        aiChat: {
          llm: { baseUrl: 'http://127.0.0.1:9', model: 'm' },
          agents: { sre: { systemPrompt: 'x', model: 'missing' } },
        },
      }),
    ).rejects.toThrow('aiChat.agents.sre.model: unknown model missing');
  });

  it('answers 429 TooManyActiveRuns beyond runsPerUser, for that user only', async () => {
    const llm = await llmServer(() => call('demo_change-thing', { name: 'x' }));
    const { server, close } = await start({
      aiChat: { llm: { baseUrl: llm.url, model: 'm' }, runsPerUser: 1 },
    });
    try {
      const first = await send(server, undefined);
      const chunks = await parseSse(first.text);
      expect(chunks.some(c => c.type === 'tool-approval-request')).toBe(true);

      const second = await send(server, undefined);
      expect(second.status).toBe(429);
      expect(second.body.error).toMatchObject({ name: 'TooManyActiveRuns' });

      const other = await send(server, undefined, bob);
      expect(other.status).toBe(200);
    } finally {
      await close();
    }
  });

  it('answers 503 BackendBusy with Retry-After when concurrentRunsLimit is reached, and creates no run', async () => {
    const llm = await llmServer(() => text('never'));
    const { server, close } = await start({
      aiChat: { llm: { baseUrl: llm.url, model: 'm' }, concurrentRunsLimit: 0 },
    });
    try {
      const refused = await send(server, undefined);
      expect(refused.status).toBe(503);
      expect(refused.headers['retry-after']).toBe('3');
      expect(refused.headers['access-control-expose-headers']).toContain(
        'Retry-After',
      );
      expect(refused.body.error).toMatchObject({ name: 'BackendBusy' });
      expect(llm.requests).toHaveLength(0);

      const sessions = await request(server)
        .get('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .expect(200);
      const detail = await request(server)
        .get(`/api/ai-chat/sessions/${sessions.body.items[0].id}`)
        .set('Authorization', alice)
        .expect(200);
      expect(detail.body.run).toBeUndefined();
      expect(detail.body.runs ?? []).toEqual([]);
      expect(detail.body.items).toEqual([]);
    } finally {
      await close();
    }
  });
});
