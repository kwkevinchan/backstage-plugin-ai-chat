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
import { OwnerOrShareAccessControl, type ModelMetadata } from '../application';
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
});
