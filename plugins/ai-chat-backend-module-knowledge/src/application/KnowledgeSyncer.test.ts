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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { CATALOG_FILTER_EXISTS } from '@backstage/catalog-client';
import type { Entity } from '@backstage/catalog-model';
import { MemoryKnowledgeStore } from '../adapters/inMemory/MemoryKnowledgeStore';
import { KnowledgeSyncer, type KnowledgeSyncerDeps } from './KnowledgeSyncer';

describe('KnowledgeSyncer', () => {
  it('incrementally indexes added, updated, and deleted Catalog and TechDocs documents', async () => {
    const store = new MemoryKnowledgeStore();
    let entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'payments',
          namespace: 'default',
          description: 'Handles payment processing.',
          annotations: {
            'backstage.io/techdocs-ref': 'dir:.',
          },
        },
        spec: {
          type: 'service',
          lifecycle: 'production',
          owner: 'team-payments',
        },
      },
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'billing',
          namespace: 'default',
          description: 'Handles invoicing.',
        },
      },
    ];

    let techdocsText = 'Initial payments runbook text.';
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        docs: [
          {
            location: 'runbook/',
            title: 'Runbook',
            text: techdocsText,
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const syncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store,
      catalog: {
        getEntities: async () => ({ items: entities }),
      },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
      fetchImpl: fetchMock,
    });

    // 1. Initial sync indexes 2 catalog docs + 1 techdocs page.
    const first = await syncer.syncOnce();
    expect(first).toEqual({ indexedDocs: 3, skippedDocs: 0, deletedDocs: 0 });
    expect((await store.search('invoicing')).length).toBe(1);
    const runbookResults = await store.search('Initial payments runbook');
    expect(runbookResults.length).toBeGreaterThanOrEqual(1);
    expect(runbookResults[0].docRef).toBe(
      'techdocs:component:default/payments/runbook',
    );

    // 2. Second sync with no changes skips all 3 docs.
    const second = await syncer.syncOnce();
    expect(second).toEqual({ indexedDocs: 0, skippedDocs: 3, deletedDocs: 0 });

    // 3. Modify TechDocs and delete billing entity.
    techdocsText = 'Updated payments failover guide.';
    entities = [entities[0]];
    const third = await syncer.syncOnce();
    expect(third).toEqual({ indexedDocs: 1, skippedDocs: 1, deletedDocs: 1 });
    expect(await store.search('invoicing')).toEqual([]);
    expect((await store.search('failover guide')).length).toBe(1);
  });

  it('preserves indexed TechDocs on transient non-404 failures and deletes on 404', async () => {
    const store = new MemoryKnowledgeStore();
    const entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'payments',
          namespace: 'default',
          annotations: {
            'backstage.io/techdocs-ref': 'dir:.',
          },
        },
      },
    ];

    let mode: 'ok' | '500' | 'throw' | '404' = 'ok';
    const fetchMock = jest.fn(async () => {
      if (mode === 'throw') {
        throw new Error('network timeout');
      }
      if (mode === '500') {
        return { ok: false, status: 500 };
      }
      if (mode === '404') {
        return { ok: false, status: 404 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          docs: [
            {
              location: 'runbook/',
              title: 'Runbook',
              text: 'Payments emergency rollback steps.',
            },
          ],
        }),
      };
    }) as unknown as typeof fetch;

    const syncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store,
      catalog: { getEntities: async () => ({ items: entities }) },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
      fetchImpl: fetchMock,
    });

    // Initial sync indexes catalog + techdocs.
    expect(await syncer.syncOnce()).toEqual({
      indexedDocs: 2,
      skippedDocs: 0,
      deletedDocs: 0,
    });
    expect((await store.search('emergency rollback')).length).toBe(1);

    // 500 error preserves existing TechDocs doc.
    mode = '500';
    expect(await syncer.syncOnce()).toEqual({
      indexedDocs: 0,
      skippedDocs: 1,
      deletedDocs: 0,
    });
    expect((await store.search('emergency rollback')).length).toBe(1);

    // Network error preserves existing TechDocs doc.
    mode = 'throw';
    expect(await syncer.syncOnce()).toEqual({
      indexedDocs: 0,
      skippedDocs: 1,
      deletedDocs: 0,
    });
    expect((await store.search('emergency rollback')).length).toBe(1);

    // 404 removes the deleted TechDocs doc.
    mode = '404';
    expect(await syncer.syncOnce()).toEqual({
      indexedDocs: 0,
      skippedDocs: 1,
      deletedDocs: 1,
    });
    expect(await store.search('emergency rollback')).toEqual([]);
  });

  it('keeps the pages of an entity whose TechDocs index cannot be chunked and syncs the others', async () => {
    const store = new MemoryKnowledgeStore();
    const entity = (name: string): Entity => ({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name,
        namespace: 'default',
        annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
      },
    });
    let broken = false;
    const fetchMock = jest.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({
        docs:
          broken && url.includes('payments')
            ? [null]
            : [
                {
                  location: 'runbook/',
                  title: 'Runbook',
                  text: url.includes('payments')
                    ? 'Payments rollback steps.'
                    : 'Billing rollback steps.',
                },
              ],
      }),
    })) as unknown as typeof fetch;
    const logger = mockServices.logger.mock();
    const syncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store,
      catalog: {
        getEntities: async () => ({
          items: [entity('payments'), entity('billing')],
        }),
      },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger,
      fetchImpl: fetchMock,
    });
    await syncer.syncOnce();

    broken = true;
    const result = await syncer.syncOnce();

    expect(result.deletedDocs).toBe(0);
    expect((await store.search('Payments rollback')).length).toBeGreaterThan(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('component:default/payments'),
    );
  });

  it('continues syncing remaining entities when one Catalog entity fails to index', async () => {
    const baseStore = new MemoryKnowledgeStore();
    const entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'broken',
          namespace: 'default',
          description: 'Triggers embedding error.',
        },
      },
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'healthy',
          namespace: 'default',
          description: 'Healthy catalog service.',
        },
      },
    ];

    const failingStore: typeof baseStore = Object.assign(
      Object.create(Object.getPrototypeOf(baseStore)),
      baseStore,
      {
        async index(chunks: Parameters<typeof baseStore.index>[0]) {
          if (chunks[0]?.entityRef === 'component:default/broken') {
            throw new Error('embedding 400 bad request');
          }
          return baseStore.index(chunks);
        },
      },
    );

    const syncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store: failingStore,
      catalog: { getEntities: async () => ({ items: entities }) },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
    });

    const result = await syncer.syncOnce();
    expect(result).toEqual({ indexedDocs: 1, skippedDocs: 0, deletedDocs: 0 });
    const hits = await baseStore.search('Healthy catalog');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits.every(h => h.entityRef === 'component:default/healthy')).toBe(
      true,
    );
  });

  it('isolates per-page TechDocs index failures so remaining pages of the same entity still index', async () => {
    const baseStore = new MemoryKnowledgeStore();
    const entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'payments',
          namespace: 'default',
          annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
        },
      },
    ];

    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        docs: [
          {
            location: 'broken-page/',
            title: 'Broken',
            text: 'Page that fails to write.',
          },
          {
            location: 'healthy-page/',
            title: 'Healthy',
            text: 'Healthy failover instructions.',
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const failingStore: typeof baseStore = Object.assign(
      Object.create(Object.getPrototypeOf(baseStore)),
      baseStore,
      {
        async index(chunks: Parameters<typeof baseStore.index>[0]) {
          if (chunks[0]?.docRef.endsWith('/broken-page')) {
            throw new Error('simulated single-page db error');
          }
          return baseStore.index(chunks);
        },
      },
    );

    const syncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store: failingStore,
      catalog: { getEntities: async () => ({ items: entities }) },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
      fetchImpl: fetchMock,
    });

    const result = await syncer.syncOnce();
    // 1 catalog entity + 1 healthy TechDocs page succeeded; broken-page logged & skipped.
    expect(result).toEqual({ indexedDocs: 2, skippedDocs: 0, deletedDocs: 0 });
    const hits = await baseStore.search('Healthy failover');
    expect(hits).toHaveLength(1);
    expect(hits[0].docRef).toBe(
      'techdocs:component:default/payments/healthy-page',
    );
  });

  it('re-chunks Catalog and TechDocs documents when chunkTokenLimit changes', async () => {
    const store = new MemoryKnowledgeStore();
    const entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'payments',
          namespace: 'default',
          description: 'Payments service documentation.',
          annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
        },
      },
    ];
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        docs: [
          {
            location: 'guide/',
            title: 'Guide',
            text: 'Static TechDocs page body.',
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const makeSyncer = (chunkTokenLimit: number) =>
      new KnowledgeSyncer({
        sources: ['techdocs', 'catalog'],
        store,
        catalog: { getEntities: async () => ({ items: entities }) },
        auth: {
          getOwnServiceCredentials: async () => mockCredentials.service(),
          getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
        },
        discovery: {
          getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
        },
        logger: mockServices.logger.mock(),
        fetchImpl: fetchMock,
        chunkTokenLimit,
      });

    expect(await makeSyncer(256).syncOnce()).toEqual({
      indexedDocs: 2,
      skippedDocs: 0,
      deletedDocs: 0,
    });
    expect(await makeSyncer(256).syncOnce()).toEqual({
      indexedDocs: 0,
      skippedDocs: 2,
      deletedDocs: 0,
    });
    // Changing chunkTokenLimit invalidates both Catalog and TechDocs hashes.
    expect(await makeSyncer(128).syncOnce()).toEqual({
      indexedDocs: 2,
      skippedDocs: 0,
      deletedDocs: 0,
    });
  });

  it('honors AbortSignal by stopping early, forwarding signal to fetch, and skipping deletion on abort', async () => {
    const store = new MemoryKnowledgeStore();
    const entities: Entity[] = [
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'alpha',
          namespace: 'default',
          description: 'Alpha service.',
          annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
        },
      },
      {
        apiVersion: 'backstage.io/v1alpha1',
        kind: 'Component',
        metadata: {
          name: 'beta',
          namespace: 'default',
          description: 'Beta service.',
        },
      },
    ];

    let capturedSignal: AbortSignal | undefined;
    const controller = new AbortController();
    const fetchMock = jest.fn(async (_url: unknown, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      controller.abort();
      throw new Error('aborted');
    }) as unknown as typeof fetch;

    const deleteSpy = jest.spyOn(store, 'deleteDocument');

    // Seed store first so an aborted run must NOT delete existing docs.
    const seedSyncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store,
      catalog: { getEntities: async () => ({ items: entities }) },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
      fetchImpl: jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          docs: [{ location: 'index/', title: 'Alpha', text: 'Alpha docs.' }],
        }),
      })) as unknown as typeof fetch,
    });
    await seedSyncer.syncOnce();

    // Already-aborted signal returns immediately without touching catalog or store.
    const preAborted = new AbortController();
    preAborted.abort();
    const getEntitiesSpy = jest.fn(async () => ({ items: entities }));
    const abortedSyncer = new KnowledgeSyncer({
      sources: ['techdocs', 'catalog'],
      store,
      catalog: { getEntities: getEntitiesSpy },
      auth: {
        getOwnServiceCredentials: async () => mockCredentials.service(),
        getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
      },
      discovery: {
        getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
      },
      logger: mockServices.logger.mock(),
      fetchImpl: fetchMock,
    });

    expect(await abortedSyncer.syncOnce(preAborted.signal)).toEqual({
      indexedDocs: 0,
      skippedDocs: 0,
      deletedDocs: 0,
    });
    expect(getEntitiesSpy).not.toHaveBeenCalled();

    // Mid-sync abort forwards signal to fetch and skips deleteMissingDocuments.
    await abortedSyncer.syncOnce(controller.signal);
    expect(capturedSignal).toBe(controller.signal);
    expect(deleteSpy).not.toHaveBeenCalled();
    const preservedHashes = await store.getDocumentHashes();
    expect(preservedHashes.size).toBe(3);
    expect(preservedHashes.has('techdocs:component:default/alpha/index')).toBe(
      true,
    );
  });

  describe('sources, batches, and rate limiting', () => {
    const component = (name: string, techdocs = false): Entity => ({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name,
        namespace: 'default',
        description: `The ${name} service.`,
        ...(techdocs && {
          annotations: { 'backstage.io/techdocs-ref': 'dir:.' },
        }),
      },
    });

    function makeSyncer(options: Partial<KnowledgeSyncerDeps>) {
      return new KnowledgeSyncer({
        store: new MemoryKnowledgeStore(),
        catalog: { getEntities: async () => ({ items: [] }) },
        auth: {
          getOwnServiceCredentials: async () => mockCredentials.service(),
          getPluginRequestToken: async () => ({ token: 'techdocs-token' }),
        },
        discovery: {
          getBaseUrl: async () => 'http://techdocs.local/api/techdocs',
        },
        logger: mockServices.logger.mock(),
        fetchImpl: jest.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            docs: [{ location: 'guide/', title: 'Guide', text: 'Guide body.' }],
          }),
        })) as unknown as typeof fetch,
        ...options,
      });
    }

    it('syncs only TechDocs by default and removes indexed catalog documents', async () => {
      const store = new MemoryKnowledgeStore();
      const catalog = {
        getEntities: jest.fn(async () => ({
          items: [component('payments', true), component('billing')],
        })),
      };
      await makeSyncer({
        store,
        catalog,
        sources: ['techdocs', 'catalog'],
      }).syncOnce();
      catalog.getEntities.mockClear();

      const result = await makeSyncer({ store, catalog }).syncOnce();

      expect(result).toEqual({
        indexedDocs: 0,
        skippedDocs: 1,
        deletedDocs: 2,
      });
      expect(catalog.getEntities.mock.calls).toEqual([
        [
          {
            filter: {
              'metadata.annotations.backstage.io/techdocs-ref':
                CATALOG_FILTER_EXISTS,
            },
          },
          expect.anything(),
        ],
      ]);
      expect([...(await store.getDocumentHashes()).keys()]).toEqual([
        'techdocs:component:default/payments/guide',
      ]);
    });

    it('asks for the catalog kinds and indexes the documents in batches', async () => {
      const store = new MemoryKnowledgeStore();
      const index = jest.spyOn(store, 'index');
      const entities = Array.from({ length: 100 }, (_, i) =>
        component(`service-${i}`),
      );
      const getEntities = jest.fn(async () => ({ items: entities }));

      const result = await makeSyncer({
        store,
        catalog: { getEntities },
        sources: ['catalog'],
        catalogKinds: ['component'],
      }).syncOnce();

      expect(result.indexedDocs).toBe(100);
      expect(getEntities.mock.calls).toEqual([
        [{ filter: { kind: ['component'] } }, expect.anything()],
      ]);
      // Each entity has 2 chunks, so 200 chunks fit in 4 batches of 64.
      expect(index.mock.calls.length).toBeLessThanOrEqual(4);
    });

    it('writes the documents of a failed batch one by one', async () => {
      const store = new MemoryKnowledgeStore();
      const write = store.index.bind(store);
      jest.spyOn(store, 'index').mockImplementation(async chunks => {
        if (chunks.some(c => c.entityRef === 'component:default/broken')) {
          throw new Error('embedding 400 bad request');
        }
        await write(chunks);
      });
      const logger = mockServices.logger.mock();

      const result = await makeSyncer({
        store,
        logger,
        catalog: {
          getEntities: async () => ({
            items: [component('healthy'), component('broken')],
          }),
        },
        sources: ['catalog'],
      }).syncOnce();

      expect(result.indexedDocs).toBe(1);
      expect([...(await store.getDocumentHashes()).keys()]).toEqual([
        'catalog:component:default/healthy',
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('component:default/broken'),
      );
    });

    it.each<[string, Error]>([
      [
        'the embeddings endpoint',
        new Error('Embedding request failed with HTTP 429 from http://x'),
      ],
      [
        'a status code in the cause chain',
        Object.assign(new Error('embed failed'), {
          cause: Object.assign(new Error('slow down'), { statusCode: 429 }),
        }),
      ],
    ])(
      'stops on rate limiting from %s and deletes nothing',
      async (_name, error) => {
        const store = new MemoryKnowledgeStore();
        let items = [component('old')];
        const catalog = { getEntities: async () => ({ items }) };
        await makeSyncer({ store, catalog, sources: ['catalog'] }).syncOnce();

        items = Array.from({ length: 100 }, (_, i) => component(`new-${i}`));
        const index = jest.spyOn(store, 'index').mockRejectedValue(error);
        const deleteDocument = jest.spyOn(store, 'deleteDocument');
        const logger = mockServices.logger.mock();
        const result = await makeSyncer({
          store,
          catalog,
          logger,
          sources: ['catalog'],
        }).syncOnce();

        expect(result).toEqual({
          indexedDocs: 0,
          skippedDocs: 0,
          deletedDocs: 0,
        });
        expect(index).toHaveBeenCalledTimes(1);
        expect(deleteDocument).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('HTTP 429'),
        );
      },
    );
  });
});
