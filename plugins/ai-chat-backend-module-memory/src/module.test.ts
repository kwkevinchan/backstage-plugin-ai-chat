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
  type Hooks,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { aiChatMemoryModule } from './module';

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING;

describe('aiChatMemoryModule onRunEnd hook', () => {
  const databases = POSTGRES_URL
    ? TestDatabases.create({ ids: ['POSTGRES_16'] })
    : undefined;

  it('only enqueues runs in onRunEnd without calling readRunItems and never throws on enqueue failure', async () => {
    if (!databases) {
      return;
    }

    const db = await databases.init('POSTGRES_16');
    const onRunEndHooks: Hooks['onRunEnd'][] = [];
    const registeredActions: string[] = [];
    const readRunItems = jest.fn(async () => undefined);

    const stubHostPlugin = createBackendPlugin({
      pluginId: 'ai-chat',
      register(reg) {
        reg.registerExtensionPoint(aiChatHarnessExtensionPoint, {
          addAgent: jest.fn(),
          addAgentRuntime: jest.fn(),
          addContextProvider: jest.fn(),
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
});
