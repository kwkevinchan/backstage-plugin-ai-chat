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
  coreServices,
  createBackendPlugin,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  TestDatabases,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import {
  aiChatHarnessExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
  type ContextProvider,
  type Hooks,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { MemoryMemoryStore } from './adapters/inMemory/MemoryMemoryStore';
import { aiChatMemoryModule, createAiChatMemoryModule } from './module';

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING;

describe('aiChatMemoryModule onRunEnd hook', () => {
  const databases = POSTGRES_URL
    ? TestDatabases.create({ ids: ['POSTGRES_18'] })
    : undefined;

  it('only enqueues runs in onRunEnd without calling readRunItems and never throws on enqueue failure', async () => {
    if (!databases) {
      return;
    }

    const db = await databases.init('POSTGRES_18');
    const onRunEndHooks: Hooks['onRunEnd'][] = [];
    const registeredProviders: ContextProvider[] = [];
    const registeredActions: string[] = [];
    const readRunItems = jest.fn(async () => undefined);

    const stubHostPlugin = createBackendPlugin({
      pluginId: 'ai-chat',
      register(reg) {
        reg.registerExtensionPoint(aiChatHarnessExtensionPoint, {
          addAgent: jest.fn(),
          addAgentRuntime: jest.fn(),
          addContextProvider: (provider: ContextProvider) => {
            registeredProviders.push(provider);
          },
          addEmbeddingProvider: jest.fn(),
          addHook: (name, fn) => {
            if (name === 'onRunEnd') {
              onRunEndHooks.push(fn as Hooks['onRunEnd']);
            }
          },
          addModelClient: jest.fn(),
          addModelProvider: jest.fn(),
          addSkill: jest.fn(),
          addSkillProvider: jest.fn(),
          setModelFetch: jest.fn(),
        });
        reg.registerExtensionPoint(aiChatRunItemsExtensionPoint, {
          getRunItemsReader: () => ({ readRunItems }),
        });
        reg.registerExtensionPoint(aiChatModelsExtensionPoint, {
          getModelsHandle: () => ({
            generateText: jest.fn(async () => ({ text: '{"memories":[]}' })),
            getEmbeddingClient: jest.fn(async () => undefined),
          }),
        });
        reg.registerInit({
          deps: { logger: coreServices.logger },
          async init() {},
        });
      },
    });

    const mockCatalogFactory = createServiceFactory({
      service: catalogServiceRef,
      deps: {},
      factory: () => ({ getEntityByRef: async () => undefined } as any),
    });

    const mockActionsRegistryFactory = createServiceFactory({
      service: actionsRegistryServiceRef,
      deps: {},
      factory: () => ({
        register: (opts: { name: string }) => {
          registeredActions.push(opts.name);
        },
      }),
    });

    const { server } = await startTestBackend({
      features: [
        mockServices.database.factory({ knex: db }),
        mockCatalogFactory,
        mockActionsRegistryFactory,
        stubHostPlugin,
        aiChatMemoryModule,
      ],
    });

    try {
      expect(onRunEndHooks).toHaveLength(1);
      expect(
        registeredProviders.map(p => ({ id: p.id, placement: p.placement })),
      ).toEqual([
        { id: 'personal-memory-core', placement: 'prefix' },
        { id: 'personal-memory-recall', placement: 'trailing' },
        { id: 'repo-memory', placement: undefined },
      ]);
      expect(registeredActions.sort()).toEqual([
        'memory.delete',
        'memory.list',
        'memory.save',
        'memory.update',
      ]);

      await onRunEndHooks[0]({
        sessionId: 'sess-1',
        runId: 'run-enqueue-only',
        agentId: 'default',
        userRef: 'user:default/alice',
        status: 'completed',
        usage: { stepsUsed: 1, toolCallsUsed: 0, elapsedSeconds: 1 },
      });

      // A run that must leave personal memory alone is not learned from.
      await onRunEndHooks[0]({
        sessionId: 'sess-1',
        runId: 'run-memory-denied',
        agentId: 'default',
        userRef: 'user:default/alice',
        status: 'completed',
        usage: { stepsUsed: 1, toolCallsUsed: 0, elapsedSeconds: 1 },
        personalMemory: 'deny',
      });
      expect(
        await db('ai_chat_memory_extraction_queue')
          .where({ run_id: 'run-memory-denied' })
          .first(),
      ).toBeUndefined();

      // Hook must NOT call readRunItems directly.
      expect(readRunItems).not.toHaveBeenCalled();

      const queued = await db('ai_chat_memory_extraction_queue')
        .where({ run_id: 'run-enqueue-only' })
        .first();
      expect(queued).toBeDefined();
      expect(queued.user_ref).toBe('user:default/alice');

      // Even if the database is closed / unavailable, onRunEnd must not throw.
      await db.destroy();
      await expect(
        onRunEndHooks[0]({
          sessionId: 'sess-2',
          runId: 'run-after-db-close',
          agentId: 'default',
          userRef: 'user:default/alice',
          status: 'completed',
          usage: { stepsUsed: 1, toolCallsUsed: 0, elapsedSeconds: 1 },
        }),
      ).resolves.toBeUndefined();
    } finally {
      await server.stop();
    }
  });

  it('createAiChatMemoryModule injects a custom store and skips expireAll when managesLifecycle is true', async () => {
    if (!databases) {
      return;
    }

    const db = await databases.init('POSTGRES_18');
    const backing = new MemoryMemoryStore();
    const expireAllSpy = jest.fn(async () => 0);
    const customStore = Object.assign(Object.create(backing), {
      capabilities: { managesLifecycle: true },
      expireAll: expireAllSpy,
    });
    let scheduledFn: ((signal: AbortSignal) => Promise<void>) | undefined;

    const stubHostPlugin = createBackendPlugin({
      pluginId: 'ai-chat',
      register(reg) {
        reg.registerExtensionPoint(aiChatHarnessExtensionPoint, {
          addAgent: jest.fn(),
          addAgentRuntime: jest.fn(),
          addContextProvider: jest.fn(),
          addEmbeddingProvider: jest.fn(),
          addHook: jest.fn(),
          addModelClient: jest.fn(),
          addModelProvider: jest.fn(),
          addSkill: jest.fn(),
          addSkillProvider: jest.fn(),
          setModelFetch: jest.fn(),
        });
        reg.registerExtensionPoint(aiChatRunItemsExtensionPoint, {
          getRunItemsReader: () => ({ readRunItems: async () => undefined }),
        });
        reg.registerExtensionPoint(aiChatModelsExtensionPoint, {
          getModelsHandle: () => ({
            generateText: jest.fn(async () => ({ text: '{"memories":[]}' })),
            getEmbeddingClient: jest.fn(async () => undefined),
          }),
        });
        reg.registerInit({
          deps: { logger: coreServices.logger },
          async init() {},
        });
      },
    });

    const mockCatalogFactory = createServiceFactory({
      service: catalogServiceRef,
      deps: {},
      factory: () => ({ getEntityByRef: async () => undefined } as any),
    });

    const mockActionsRegistryFactory = createServiceFactory({
      service: actionsRegistryServiceRef,
      deps: {},
      factory: () => ({ register: jest.fn() }),
    });

    const mockSchedulerFactory = createServiceFactory({
      service: coreServices.scheduler,
      deps: {},
      factory: () =>
        ({
          scheduleTask: async (task: {
            fn: (signal: AbortSignal) => Promise<void>;
          }) => {
            scheduledFn = task.fn;
          },
        } as any),
    });

    const createStoreSpy = jest.fn(() => customStore);
    const { server } = await startTestBackend({
      features: [
        mockServices.database.factory({ knex: db }),
        mockCatalogFactory,
        mockActionsRegistryFactory,
        mockSchedulerFactory,
        stubHostPlugin,
        createAiChatMemoryModule({ createStore: createStoreSpy }),
      ],
    });

    try {
      expect(createStoreSpy).toHaveBeenCalledTimes(1);
      expect(scheduledFn).toBeDefined();
      await scheduledFn!(new AbortController().signal);
      expect(expireAllSpy).not.toHaveBeenCalled();
    } finally {
      await server.stop();
      await db.destroy();
    }
  });
});
