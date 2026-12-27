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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type {
  ModelChunk,
  ModelClient,
  ModelInput,
  ModelStreamOptions,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import express from 'express';
import request from 'supertest';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import { createRouter } from '../adapters/http';
import { inputConfigOf } from '../adapters/http/controllers/attachments';
import {
  KnexAttachmentStore,
  KnexExternalThreadRepository,
  KnexItemLog,
  KnexModelInputLog,
  KnexQueuedMessageRepository,
  KnexRunRepository,
  KnexSessionRepository,
  KnexShareRepository,
} from '../adapters/persistence';
import { type ModelMetadata } from '../application';
import { OwnerOrShareAccessControl } from './__testUtils__/OwnerOrShareAccessControl';
import { readAiChatConfig } from '../config';
import type { Principal } from '../domain';
import { createHost } from '../host';
import { createMigratedDb } from '../__testUtils__';
import { shareRecipientsForTest } from '../__testUtils__/shareCatalog';
import { FakeEntityReader } from './__testUtils__';
import {
  FakeClock,
  FakeToolGateway,
  SequentialIdGenerator,
} from '@kwkevinchan/ai-chat-harness/testing';

function recordingModel(
  reply: string,
  capabilities: { images: boolean; reasoning?: boolean },
) {
  const calls: Array<{ input: ModelInput; opts: ModelStreamOptions }> = [];
  const client: ModelClient = {
    capabilities: {
      parallelToolCalls: false,
      images: capabilities.images,
      reasoning: capabilities.reasoning ?? false,
    },
    async *stream(input, opts): AsyncIterable<ModelChunk> {
      calls.push({ input, opts });
      yield { type: 'text', text: reply };
    },
  };
  return { client, calls };
}

function principalOf(userRef: string): Principal {
  return {
    userRef,
    ownershipRefs: [userRef],
    credentials: mockCredentials.user(userRef),
  };
}

describe('in-conversation model switcher & reasoning effort routes', () => {
  let db: Awaited<ReturnType<typeof createMigratedDb>>;
  const supervisors: Array<{ shutdown(ms?: number): Promise<void> }> = [];

  afterEach(async () => {
    for (const supervisor of supervisors.splice(0)) {
      await supervisor.shutdown(0);
    }
    if (db) {
      await db.destroy();
    }
  });

  async function setupApp() {
    db = await createMigratedDb();
    const clock = new FakeClock(new Date('2026-06-01T10:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const logger = mockServices.logger.mock();
    const secretKey = ['top-secret', 'provider-api-key'].join('-');
    const rootConfig = mockServices.rootConfig({
      data: {
        aiChat: {
          llm: {
            provider: 'openai',
            baseUrl: 'https://internal-gateway.local/v1',
            apiKey: secretKey,
            model: 'gpt-fast',
            title: 'Fast Default',
            images: false,
            reasoning: false,
            contextWindow: 64000,
          },
          models: {
            reasoner: {
              provider: 'anthropic',
              baseUrl: 'https://private-anthropic.local/v1',
              apiKey: ['another-secret', 'key'].join('-'),
              model: 'claude-think',
              title: 'Deep Reasoner',
              images: true,
              reasoning: true,
              contextWindow: 200000,
            },
            restricted: {
              provider: 'google',
              baseUrl: 'https://private-google.local/v1',
              apiKey: ['restricted', 'secret'].join('-'),
              model: 'gemini-pro',
              title: 'Restricted Model',
              images: false,
              reasoning: true,
            },
          },
          agents: {
            default: {
              allowedModels: ['default', 'reasoner'],
            },
            locked: {
              model: 'default',
            },
            remote: {
              runtime: 'external-bot',
            },
          },
        },
      },
    });

    const aiChat = readAiChatConfig(rootConfig);
    const defaultModel = recordingModel('from-default', {
      images: false,
      reasoning: false,
    });
    const reasonerModel = recordingModel('from-reasoner', {
      images: true,
      reasoning: true,
    });
    const restrictedModel = recordingModel('from-restricted', {
      images: false,
      reasoning: true,
    });

    const dummyRuntime: AgentRuntime = {
      id: 'external-bot',
      async *runTurn() {
        yield { type: 'text.delta', text: 'from-external' };
      },
    };
    const agentRuntimes = new Map([['external-bot', dummyRuntime]]);

    const catalog = new ConfigAgentCatalog(
      rootConfig,
      logger,
      [],
      undefined,
      new Set(['default', 'reasoner', 'restricted']),
      new Set(['external-bot']),
    );

    const modelMetadata = new Map<string, ModelMetadata>([
      [
        'default',
        {
          id: 'default',
          title: aiChat.llm.title,
          images: aiChat.llm.images,
          reasoning: aiChat.llm.reasoning,
          contextWindow: aiChat.llm.contextWindow,
        },
      ],
      ...[...aiChat.models].map(
        ([id, s]) =>
          [
            id,
            {
              id,
              ...(s.title !== undefined && { title: s.title }),
              images: s.images,
              reasoning: s.reasoning,
              ...(s.contextWindow !== undefined && {
                contextWindow: s.contextWindow,
              }),
            },
          ] as const,
      ),
    ]);

    const attachments = new KnexAttachmentStore(db, clock, ids);
    const sessions = new KnexSessionRepository(
      db,
      clock,
      ids,
      logger,
      attachments,
    );
    const shares = new KnexShareRepository(db, clock, ids);
    const host = createHost({
      items: new KnexItemLog(db, clock),
      sessions,
      runs: new KnexRunRepository(db, clock, ids),
      queue: new KnexQueuedMessageRepository(db, clock, ids),
      shares,
      modelInputs: new KnexModelInputLog(db, clock),
      externalThreads: new KnexExternalThreadRepository(db),
      agentRuntimes,
      access: new OwnerOrShareAccessControl(),
      attachments,
      entities: new FakeEntityReader([]),
      agents: catalog,
      tools: new FakeToolGateway([]),
      model: defaultModel.client,
      models: new Map([
        ['reasoner', reasonerModel.client],
        ['restricted', restrictedModel.client],
      ]),
      modelMetadata,
      audit: {
        begin: async () => ({ success: async () => {}, fail: async () => {} }),
      },
      clock,
      ids,
      logger,
      recipients: shareRecipientsForTest(),
      images: {
        enabled: aiChat.llm.images,
        ...aiChat.input.images,
      },
      settings: {
        limits: {
          maxSteps: 5,
          maxToolCallsPerRun: 10,
          runTimeoutSeconds: 60,
          maxToolCallsPerStep: 5,
          readConcurrency: 2,
          toolTimeoutSeconds: 30,
        },
        budget: {
          tokenBudget: aiChat.context.tokenBudget,
          keepRecentSteps: aiChat.context.keepRecentSteps,
        },
      },
    });
    supervisors.push(host.supervisor);

    const configuredAgents = await catalog.listAgents();
    const app = express()
      .use(
        createRouter({
          principal: async () => principalOf('user:default/jane'),
          useCases: host.useCases,
          inputConfig: inputConfigOf({
            images: {
              enabled: aiChat.llm.images,
              maxPerMessage: aiChat.input.images.maxPerMessage,
              maxBytes: aiChat.input.images.maxBytes,
              maxBytesPerInput: aiChat.input.images.maxBytesPerInput,
              maxPendingPerSession: aiChat.input.images.maxPendingPerSession,
            },
            insertMaxPerRun: aiChat.input.insertMaxPerRun,
            queueMaxMessages: aiChat.input.queueMaxMessages,
            references: aiChat.input.references,
            context: { tokenBudget: aiChat.context.tokenBudget },
            models: host.models.list(),
            agentModels: host.models.agentModelsOf(configuredAgents),
            defaultAgentId: catalog.defaultAgentId(),
          }),
          logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );

    return { app, defaultModel, reasonerModel, restrictedModel, secretKey };
  }

  it('exposes sanitized models and agentModels in GET /input-config without leaking apiKey, baseUrl, or provider', async () => {
    const { app, secretKey } = await setupApp();
    const res = await request(app).get('/input-config').expect(200);
    const serialized = JSON.stringify(res.body);

    expect(serialized).not.toContain(secretKey);
    expect(serialized).not.toContain('internal-gateway.local');
    expect(serialized).not.toContain('private-anthropic.local');
    expect(serialized).not.toContain('apiKey');
    expect(serialized).not.toContain('baseUrl');
    expect(serialized).not.toContain('"provider"');

    expect(res.body.defaultAgentId).toBe('default');
    expect(res.body.models).toEqual([
      {
        id: 'default',
        title: 'Fast Default',
        images: false,
        reasoning: false,
        contextWindow: 64000,
      },
      {
        id: 'reasoner',
        title: 'Deep Reasoner',
        images: true,
        reasoning: true,
        contextWindow: 200000,
      },
      {
        id: 'restricted',
        title: 'Restricted Model',
        images: false,
        reasoning: true,
      },
    ]);
    expect(res.body.agentModels).toEqual({
      default: {
        defaultModelId: 'default',
        allowedModelIds: ['default', 'reasoner'],
      },
      locked: {
        defaultModelId: 'default',
        allowedModelIds: ['default'],
      },
      remote: {
        defaultModelId: 'default',
        allowedModelIds: [],
        externalRuntime: true,
      },
    });
  });

  it('switches models within whitelist, forwards reasoningEffort, records modelId on runs, and rejects disallowed models or unsupported reasoning with 400', async () => {
    const { app, defaultModel, reasonerModel, restrictedModel } =
      await setupApp();

    // Disallowed model on session creation -> 400 ModelNotAllowed
    const badCreate = await request(app)
      .post('/sessions')
      .send({ modelId: 'restricted' })
      .expect(400);
    expect(badCreate.body.error.name).toBe('ModelNotAllowed');

    // Create default session (with title so NameSession does not invoke default model)
    const created = await request(app)
      .post('/sessions')
      .send({ title: 'Architecture review' })
      .expect(201);
    const sessionId = created.body.id as string;

    // Disallowed model on sendMessage -> 400 ModelNotAllowed
    const badSend = await request(app)
      .post(`/sessions/${sessionId}/runs`)
      .send({ text: 'hi', modelId: 'restricted' })
      .expect(400);
    expect(badSend.body.error.name).toBe('ModelNotAllowed');
    expect(restrictedModel.calls).toHaveLength(0);

    // Non-existent model -> 400 ModelNotAllowed
    const missingSend = await request(app)
      .post(`/sessions/${sessionId}/runs`)
      .send({ text: 'hi', modelId: 'nonexistent' })
      .expect(400);
    expect(missingSend.body.error.name).toBe('ModelNotAllowed');

    // Reasoning effort on non-reasoning model -> 400 ReasoningNotSupported
    const badReasoning = await request(app)
      .post(`/sessions/${sessionId}/runs`)
      .send({ text: 'hi', modelId: 'default', reasoningEffort: 'high' })
      .expect(400);
    expect(badReasoning.body.error.name).toBe('ReasoningNotSupported');

    // Allowed reasoning model with reasoningEffort -> 200 and forwarded
    await request(app)
      .post(`/sessions/${sessionId}/runs`)
      .send({
        text: 'analyze architecture',
        modelId: 'reasoner',
        reasoningEffort: 'high',
      })
      .expect(200);

    expect(reasonerModel.calls).toHaveLength(1);
    expect(reasonerModel.calls[0].opts.reasoningEffort).toBe('high');
    expect(defaultModel.calls).toHaveLength(0);

    // Run history records actual modelId used
    const detail = await request(app).get(`/sessions/${sessionId}`).expect(200);
    expect(detail.body.runs).toHaveLength(1);
    expect(detail.body.runs[0].modelId).toBe('reasoner');

    // Persist preference via PATCH and auto-clear reasoningEffort when switching to non-reasoning model
    const patchedReasoner = await request(app)
      .patch(`/sessions/${sessionId}`)
      .send({ modelId: 'reasoner', reasoningEffort: 'medium' })
      .expect(200);
    expect(patchedReasoner.body.modelId).toBe('reasoner');
    expect(patchedReasoner.body.reasoningEffort).toBe('medium');

    const patchedDefault = await request(app)
      .patch(`/sessions/${sessionId}`)
      .send({ modelId: 'default' })
      .expect(200);
    expect(patchedDefault.body.modelId).toBe('default');
    expect(patchedDefault.body.reasoningEffort).toBeUndefined();
  });

  it('rejects model or reasoning overrides on external runtime agents with 400 ModelSelectionNotSupported', async () => {
    const { app } = await setupApp();
    const badCreate = await request(app)
      .post('/sessions')
      .send({ agentId: 'remote', modelId: 'default' })
      .expect(400);
    expect(badCreate.body.error.name).toBe('ModelSelectionNotSupported');

    const created = await request(app)
      .post('/sessions')
      .send({ agentId: 'remote' })
      .expect(201);
    const sessionId = created.body.id as string;

    const badPatch = await request(app)
      .patch(`/sessions/${sessionId}`)
      .send({ reasoningEffort: 'low' })
      .expect(400);
    expect(badPatch.body.error.name).toBe('ModelSelectionNotSupported');
  });

  it('persists resolved modelId and reasoningEffort on queued runs and preserves them when retrying a failed queued run', async () => {
    db = await createMigratedDb();
    const clock = new FakeClock(new Date('2026-06-01T10:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const logger = mockServices.logger.mock();
    const rootConfig = mockServices.rootConfig({
      data: {
        aiChat: {
          llm: {
            provider: 'openai',
            baseUrl: 'https://internal-gateway.local/v1',
            apiKey: ['default', 'key'].join('-'),
            model: 'gpt-fast',
            images: false,
            reasoning: false,
          },
          models: {
            reasoner: {
              provider: 'anthropic',
              baseUrl: 'https://private-anthropic.local/v1',
              apiKey: ['reasoner', 'key'].join('-'),
              model: 'claude-think',
              images: true,
              reasoning: true,
            },
          },
          agents: {
            default: {
              allowedModels: ['default', 'reasoner'],
            },
          },
        },
      },
    });

    let releaseTurn1!: () => void;
    let turn1StartedResolve!: () => void;
    const turn1Started = new Promise<void>(resolve => {
      turn1StartedResolve = resolve;
    });
    const turn1Gate = new Promise<void>(resolve => {
      releaseTurn1 = resolve;
    });

    const defaultModel = recordingModel('from-default', {
      images: false,
      reasoning: false,
    });
    const reasonerCalls: Array<{
      input: ModelInput;
      opts: ModelStreamOptions;
    }> = [];
    let reasonerAttempt = 0;
    const reasonerClient: ModelClient = {
      capabilities: { parallelToolCalls: false, images: true, reasoning: true },
      async *stream(input, opts): AsyncIterable<ModelChunk> {
        reasonerCalls.push({ input, opts });
        reasonerAttempt += 1;
        if (reasonerAttempt === 1) {
          turn1StartedResolve();
          await turn1Gate;
          yield { type: 'text', text: 'Turn 1 done' };
          return;
        }
        if (reasonerAttempt === 2) {
          const err = new Error('model request rejected') as Error & {
            reason?: string;
          };
          err.reason = 'rejected';
          throw err;
        }
        yield { type: 'text', text: 'Turn 2 retried ok' };
      },
    };

    const catalog = new ConfigAgentCatalog(
      rootConfig,
      logger,
      [],
      undefined,
      new Set(['default', 'reasoner']),
    );
    const modelMetadata = new Map<string, ModelMetadata>([
      ['default', { id: 'default', images: false, reasoning: false }],
      ['reasoner', { id: 'reasoner', images: true, reasoning: true }],
    ]);

    const attachments = new KnexAttachmentStore(db, clock, ids);
    const sessions = new KnexSessionRepository(db, clock, ids, logger);
    const runs = new KnexRunRepository(db, clock, ids);
    const items = new KnexItemLog(db, clock);
    const queue = new KnexQueuedMessageRepository(db, clock, ids);
    const shares = new KnexShareRepository(db, clock, ids);
    const modelInputs = new KnexModelInputLog(db, clock);
    const externalThreads = new KnexExternalThreadRepository(db);
    const host = createHost({
      agents: catalog,
      model: defaultModel.client,
      models: new Map<string, ModelClient>([['reasoner', reasonerClient]]),
      modelMetadata,
      tools: new FakeToolGateway([]),
      entities: new FakeEntityReader([]),
      recipients: shareRecipientsForTest(),
      access: new OwnerOrShareAccessControl(),
      sessions,
      runs,
      items,
      queue,
      attachments,
      shares,
      modelInputs,
      externalThreads,
      audit: {
        begin: async () => ({ success: async () => {}, fail: async () => {} }),
      },
      logger,
      clock,
      ids,
      images: {
        enabled: true,
        maxPerMessage: 4,
        maxBytes: 1024 * 1024,
        maxBytesPerInput: 4 * 1024 * 1024,
        maxPendingPerSession: 10,
        tokensPerImage: 1000,
      },
      settings: {
        limits: {
          maxSteps: 5,
          maxToolCallsPerRun: 10,
          runTimeoutSeconds: 60,
          maxToolCallsPerStep: 5,
          readConcurrency: 2,
          toolTimeoutSeconds: 30,
        },
        budget: {
          tokenBudget: 64000,
          keepRecentSteps: 4,
        },
      },
    });
    supervisors.push(host.supervisor);

    const app = express()
      .use(
        createRouter({
          principal: async () => ({
            ...principalOf('user:default/alice'),
            credentialsExpireAt: '2026-06-01T11:00:00.000Z',
          }),
          useCases: host.useCases,
          inputConfig: inputConfigOf({
            images: {
              enabled: true,
              maxPerMessage: 4,
              maxBytes: 1024 * 1024,
              maxBytesPerInput: 4 * 1024 * 1024,
              maxPendingPerSession: 10,
            },
            insertMaxPerRun: 5,
            queueMaxMessages: 5,
            references: { maxPerMessage: 5 },
          }),
          logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );

    // 1. Create session with non-default model + reasoningEffort: 'high'
    const created = await request(app)
      .post('/sessions')
      .send({
        title: 'Queued retry session',
        modelId: 'reasoner',
        reasoningEffort: 'high',
      })
      .expect(201);
    const sessionId = created.body.id as string;

    // 2. Start turn 1 (blocked in reasoner stream)
    const turn1Done = new Promise<void>((resolve, reject) => {
      request(app)
        .post(`/sessions/${sessionId}/runs`)
        .send({ text: 'First turn' })
        .expect(200)
        .end(err => (err ? reject(err) : resolve()));
    });
    await turn1Started;

    // 3. Queue turn 2 while turn 1 is still running (with full page snapshot)
    await request(app)
      .post(`/sessions/${sessionId}/queue`)
      .send({
        text: 'Second queued turn',
        page: {
          path: '/catalog/default/component/orders',
          entityRef: 'component:default/orders',
          snapshot: 'Large orders page snapshot',
        },
      })
      .expect(201);

    // 4. Release turn 1 -> afterRun auto-starts turn 2 via StartNextQueued -> turn 2 fails
    clock.advance(1000);
    releaseTurn1();
    await turn1Done;

    // Wait for queued turn 2 to start and fail
    const deadline = Date.now() + 2000;
    let queuedRunRow:
      | {
          id: string;
          status: string;
          model_id: string | null;
          reasoning_effort: string | null;
        }
      | undefined;
    while (Date.now() < deadline) {
      const rows = await db('runs')
        .where({ session_id: sessionId })
        .select('id', 'status', 'model_id', 'reasoning_effort');
      const failed = rows.find(r => r.status === 'failed');
      if (failed) {
        queuedRunRow = failed;
        break;
      }
      await new Promise(r => setTimeout(r, 20));
    }
    expect(queuedRunRow).toBeDefined();
    expect(queuedRunRow!.model_id).toBe('reasoner');
    expect(queuedRunRow!.reasoning_effort).toBe('high');

    // Verify ChatRun API also exposes modelId on the queued run
    const detailAfterFail = await request(app)
      .get(`/sessions/${sessionId}`)
      .expect(200);
    const failedChatRun = detailAfterFail.body.runs.find(
      (r: { id: string }) => r.id === queuedRunRow!.id,
    );
    expect(failedChatRun).toMatchObject({
      status: 'failed',
      modelId: 'reasoner',
    });

    // 5. Retry the failed queued run -> must preserve reasoner + reasoningEffort: 'high'
    clock.advance(1000);
    const knownRunIds = new Set(
      (await db('runs').where({ session_id: sessionId }).select('id')).map(
        r => r.id as string,
      ),
    );
    await request(app)
      .post(`/sessions/${sessionId}/runs/${queuedRunRow!.id}/retry`)
      .expect(200);

    expect(defaultModel.calls).toHaveLength(0);
    expect(reasonerCalls).toHaveLength(3);
    expect(reasonerCalls[1].opts.reasoningEffort).toBe('high');
    expect(reasonerCalls[2].opts.reasoningEffort).toBe('high');

    const allRunsAfterRetry = await db('runs')
      .where({ session_id: sessionId })
      .select('id', 'status', 'model_id', 'reasoning_effort');
    const retriedRow = allRunsAfterRetry.find(r => !knownRunIds.has(r.id));
    expect(retriedRow).toMatchObject({
      status: 'completed',
      model_id: 'reasoner',
      reasoning_effort: 'high',
    });
  });
});
