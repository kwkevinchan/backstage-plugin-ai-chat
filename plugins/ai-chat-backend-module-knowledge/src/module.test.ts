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
import {
  coreServices,
  createBackendPlugin,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import {
  actionsRegistryServiceRef,
  type ActionsRegistryActionOptions,
} from '@backstage/backend-plugin-api/alpha';
import {
  TestDatabases,
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import type { Entity } from '@backstage/catalog-model';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { aiChatModelsExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Knex } from 'knex';
import { z } from 'zod';
import { aiChatKnowledgeModule } from './module';

/** The `aiChat` block of the configuration, or a part of it. */
type AiChatConfig = Record<string, any>;

const entities: Entity[] = ['alpha', 'beta', 'gamma'].map(name => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: {
    name,
    namespace: 'default',
    description: `The ${name} service handles payments`,
  },
}));

/**
 * Stands in for a PostgreSQL database without rows. It lets the module start
 * without a server, for the tests of the configuration.
 */
function emptyPostgres(): Knex {
  const query: any = new Proxy(() => undefined, {
    get: (_target, prop) =>
      prop === 'then'
        ? (resolve: (rows: unknown[]) => void) => resolve([])
        : () => query,
  });
  const raw = () => {
    const result = Promise.resolve({ rows: [{ nspname: 'public' }] });
    return Object.assign(result, { as: () => result });
  };
  return Object.assign(() => query, {
    raw,
    client: { config: { client: 'pg' } },
    migrate: { latest: async () => [] },
  }) as unknown as Knex;
}

/** Starts the module and gives what it registered and asked for. */
async function startModule(aiChat: AiChatConfig, db: Knex = emptyPostgres()) {
  const actions = new Map<
    string,
    ActionsRegistryActionOptions<any, any, any>
  >();
  const managedEmbeddingIds: (string | undefined)[] = [];
  const scheduler = mockServices.scheduler.mock();

  const hostPlugin = createBackendPlugin({
    pluginId: 'ai-chat',
    register(reg) {
      reg.registerExtensionPoint(aiChatModelsExtensionPoint, {
        getModelsHandle: () => ({
          generateText: async () => ({ text: '' }),
          getEmbeddingClient: async embeddingId => {
            managedEmbeddingIds.push(embeddingId);
            return undefined;
          },
        }),
      });
      reg.registerInit({
        deps: { logger: coreServices.logger },
        async init() {},
      });
    },
  });

  const backend = await startTestBackend({
    features: [
      hostPlugin,
      aiChatKnowledgeModule,
      mockServices.rootConfig.factory({ data: { aiChat } }),
      mockServices.database.mock({ getClient: async () => db }).factory,
      scheduler.factory,
      createServiceFactory({
        service: catalogServiceRef,
        deps: {},
        factory: () =>
          ({
            getEntities: async () => ({ items: entities }),
            getEntityByRef: async () => entities[0],
          } as any),
      }),
      createServiceFactory({
        service: actionsRegistryServiceRef,
        deps: {},
        factory: () => ({
          register: (options: any) => {
            actions.set(options.name, options);
          },
        }),
      }),
    ],
  });
  await backend.stop();

  const syncTask = scheduler.scheduleTask.mock.calls
    .map(([task]) => task)
    .find(task => task.id === 'ai-chat-knowledge-sync');

  return {
    actions,
    managedEmbeddingIds,
    syncTask: syncTask!,
    async search(query: string, limit?: number) {
      const { output } = (await actions.get('knowledge.search')!.action({
        input: { query, ...(limit !== undefined && { limit }) },
        credentials: mockCredentials.user('user:default/alice'),
        logger: mockServices.logger.mock(),
      } as any)) as { output: { results: { docRef: string }[] } };
      return output.results;
    },
  };
}

/** An embeddings endpoint that keeps the requests and is out of order. */
async function startEmbeddingServer() {
  const requests: { url?: string; authorization?: string; body: any }[] = [];
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    requests.push({
      url: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(raw),
    });
    res.writeHead(500).end();
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>(r => server.close(() => r())),
  };
}

const managed = {
  baseUrl: 'https://embeddings.example/v1',
  model: 'managed-model',
  dimensions: 3,
};
const inline = {
  baseUrl: 'https://embeddings.example/v1',
  model: 'inline-model',
  dimensions: 3,
};

describe('aiChatKnowledgeModule configuration', () => {
  it('registers the actions and the sync with the defaults when nothing is configured', async () => {
    const { actions, syncTask } = await startModule({});

    expect([...actions.keys()].sort()).toEqual([
      'knowledge.draft_org_doc',
      'knowledge.get_doc_outline',
      'knowledge.read_section',
      'knowledge.search',
    ]);
    expect(syncTask).toMatchObject({
      frequency: { seconds: 300 },
      timeout: { seconds: 300 },
    });
    const readSection = actions.get('knowledge.read_section')!;
    const input = readSection.schema!.input!(z as any);
    const page = { docRef: 'doc', sectionId: 'section' };
    expect(input.safeParse({ ...page, limit: 12_000 }).success).toBe(true);
    expect(input.safeParse({ ...page, limit: 12_001 }).success).toBe(false);
  });

  it('forwards scheduler AbortSignal to syncOnce so an aborted task returns immediately', async () => {
    const db = emptyPostgres();
    const rawSpy = jest.spyOn(db, 'raw');
    const { syncTask } = await startModule({}, db);
    const controller = new AbortController();
    controller.abort();
    await syncTask.fn(controller.signal);
    expect(rawSpy).not.toHaveBeenCalled();
  });

  it('uses syncIntervalSeconds and maxSectionChars, with a sync timeout of at least 60 seconds', async () => {
    const { actions, syncTask } = await startModule({
      knowledge: { syncIntervalSeconds: 10, maxSectionChars: 50 },
    });

    expect(syncTask).toMatchObject({
      frequency: { seconds: 10 },
      timeout: { seconds: 60 },
    });
    const input = actions.get('knowledge.read_section')!.schema!.input!(
      z as any,
    );
    const page = { docRef: 'doc', sectionId: 'section' };
    expect(input.safeParse({ ...page, limit: 50 }).success).toBe(true);
    expect(input.safeParse({ ...page, limit: 51 }).success).toBe(false);
  });

  it.each([
    ['syncIntervalSeconds', 0],
    ['syncIntervalSeconds', 1.5],
    ['topN', 0],
    ['chunkTokenLimit', -1],
    ['maxSectionChars', 0],
    ['strongSignalRatio', 0],
  ])('does not start with %s %s', async (key, value) => {
    await expect(startModule({ knowledge: { [key]: value } })).rejects.toThrow(
      new RegExp(`Invalid config aiChat\\.knowledge\\.${key}`),
    );
  });

  describe('embedding', () => {
    it('searches the full text only when no embedding is configured', async () => {
      const { search, managedEmbeddingIds } = await startModule({});
      expect(await search('payments')).toEqual([]);
      expect(managedEmbeddingIds).toEqual([]);
    });

    it.each<[string, AiChatConfig, string | undefined]>([
      ['aiChat.embedding without any knowledge setting', {}, undefined],
      ['aiChat.embedding for an empty block', { embedding: {} }, undefined],
      ['the default by its id', { embeddingId: 'default' }, 'default'],
      ['a named one from embeddingId', { embeddingId: ' docs ' }, 'docs'],
      [
        'a named one from embedding.embeddingId',
        { embedding: { embeddingId: 'docs' } },
        'docs',
      ],
      [
        'a named one from embeddingId beside an empty block',
        { embeddingId: 'docs', embedding: {} },
        'docs',
      ],
    ])('uses the managed embedding: %s', async (_name, knowledge, id) => {
      const { search, managedEmbeddingIds } = await startModule({
        embedding: managed,
        embeddings: { docs: managed },
        knowledge,
      });
      await search('payments');
      expect(managedEmbeddingIds).toEqual([id]);
    });

    it('uses an inline endpoint instead of the managed embedding', async () => {
      const server = await startEmbeddingServer();
      try {
        const { search, managedEmbeddingIds } = await startModule({
          embedding: managed,
          knowledge: {
            embedding: {
              baseUrl: server.url,
              model: ' inline-model ',
              dimensions: 3,
              apiKey: 'key',
            },
          },
        });
        await search('payments');
        expect(server.requests).toEqual([
          {
            url: '/v1/embeddings',
            authorization: 'Bearer key',
            body: { model: 'inline-model', input: ['payments'] },
          },
        ]);
        expect(managedEmbeddingIds).toEqual([]);
      } finally {
        await server.close();
      }
    });

    it('sends the dimensions to an inline endpoint only with sendDimensions', async () => {
      const server = await startEmbeddingServer();
      try {
        const { search } = await startModule({
          knowledge: {
            embedding: { ...inline, baseUrl: server.url, sendDimensions: true },
          },
        });
        await search('payments');
        expect(server.requests.map(r => r.body)).toEqual([
          { model: 'inline-model', input: ['payments'], dimensions: 3 },
        ]);
      } finally {
        await server.close();
      }
    });

    it.each<[string, AiChatConfig, RegExp]>([
      [
        'embeddingId in both places',
        { embeddingId: 'docs', embedding: { embeddingId: 'docs' } },
        /cannot set both embeddingId and embedding\.embeddingId/,
      ],
      [
        'embeddingId with an inline endpoint',
        { embeddingId: 'docs', embedding: inline },
        /cannot combine embeddingId with inline/,
      ],
      [
        'embedding.embeddingId with an inline endpoint',
        { embedding: { embeddingId: 'docs', ...inline } },
        /cannot combine embeddingId with inline/,
      ],
      [
        'a blank embeddingId',
        { embeddingId: ' ' },
        /knowledge\.embeddingId: must be a non-empty string/,
      ],
      [
        'a blank embedding.embeddingId',
        { embedding: { embeddingId: ' ' } },
        /knowledge\.embedding\.embeddingId: must be a non-empty string/,
      ],
      [
        'an embeddingId that is not defined',
        { embeddingId: 'missing' },
        /referenced embedding "missing" is not defined at aiChat\.embeddings\.missing/,
      ],
      [
        'an empty block without aiChat.embedding',
        { embedding: {} },
        /referenced embedding "default" is not defined at aiChat\.embedding/,
      ],
      [
        'an inline endpoint without baseUrl',
        { embedding: { model: 'inline-model', dimensions: 3 } },
        /knowledge\.embedding\.baseUrl: must start with http/,
      ],
      [
        'an inline baseUrl that is not http',
        { embedding: { ...inline, baseUrl: 'embeddings.example' } },
        /knowledge\.embedding\.baseUrl: must start with http/,
      ],
      [
        'an inline endpoint without model',
        { embedding: { baseUrl: inline.baseUrl, dimensions: 3 } },
        /knowledge\.embedding\.model: must be a non-empty string/,
      ],
      [
        'an inline endpoint without dimensions',
        { embedding: { baseUrl: inline.baseUrl, model: 'inline-model' } },
        /aiChat\.knowledge\.embedding\.dimensions/,
      ],
      [
        'inline dimensions that are not positive',
        { embedding: { ...inline, dimensions: 0 } },
        /Invalid config aiChat\.knowledge\.embedding\.dimensions/,
      ],
      [
        'an inline timeout that is not positive',
        { embedding: { ...inline, timeoutSeconds: 0 } },
        /Invalid config aiChat\.knowledge\.embedding\.timeoutSeconds/,
      ],
    ])('does not start with %s', async (_name, knowledge, message) => {
      await expect(
        startModule({ embeddings: { docs: managed }, knowledge }),
      ).rejects.toThrow(message);
    });
  });
});

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_18'] });

  describe('aiChatKnowledgeModule on PostgreSQL', () => {
    it('syncs and searches the full text without a vector column, within topN', async () => {
      const db: Knex = await databases.init('POSTGRES_18');
      try {
        const { syncTask, search } = await startModule(
          { knowledge: { topN: 2, sources: ['catalog'] } },
          db,
        );
        await syncTask.fn(new AbortController().signal);

        const found = await search('alpha');
        expect([...new Set(found.map(r => r.docRef))]).toEqual([
          'catalog:component:default/alpha',
        ]);
        // Three documents match, and `topN` bounds the candidates.
        expect(await search('payments', 10)).toHaveLength(2);
        expect(
          await db.schema.hasColumn('ai_chat_knowledge_chunks', 'embedding'),
        ).toBe(false);
      } finally {
        await db.destroy();
      }
    });
  });
}
