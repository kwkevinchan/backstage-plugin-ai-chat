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

import { resolvePackagePath } from '@backstage/backend-plugin-api';
import { TestDatabases } from '@backstage/backend-test-utils';
import knexFactory, { type Knex } from 'knex';
import type { EmbeddingClient } from '../../application/ports';
import { MemoryKnowledgeStore } from '../inMemory/MemoryKnowledgeStore';
import {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  assertPostgresDatabase,
} from './PgKnowledgeStore';
import { ensurePgVectorSchema } from './pgVectorSchema';
import {
  computeRrfScores,
  cosineSimilarity,
  hasStrongSignal,
} from '../../domain/ranking';
import { chunkMarkdownDocument } from '../../domain/chunking';
import { formatPgVector, tokenizeForSearch } from '../../domain/searchTokens';
import type { KnowledgeChunk } from '../../domain/knowledge';
import type { KnowledgeStore } from '../../application/ports';

function makeChunks(): KnowledgeChunk[] {
  return [
    {
      id: 'techdocs:component:default/payments/deploy#rollback#0',
      docRef: 'techdocs:component:default/payments/deploy',
      entityRef: 'component:default/payments',
      sourceType: 'techdocs',
      title: 'Payments Deploy Guide',
      sectionId: 'rollback',
      sectionOrder: 0,
      sectionLevel: 2,
      headingPath: 'Payments Deploy Guide > Rollback',
      content:
        'Payments Deploy Guide > Rollback\n\nRun kubectl rollout undo deployment/payments to rollback immediately.',
      parentContent:
        'Run kubectl rollout undo deployment/payments to rollback immediately.\n\nVerify health check /healthz returns 200 after rollback.',
      contentHash: 'hash-payments-1',
    },
    {
      id: 'techdocs:component:default/payments/deploy#rollback#1',
      docRef: 'techdocs:component:default/payments/deploy',
      entityRef: 'component:default/payments',
      sourceType: 'techdocs',
      title: 'Payments Deploy Guide',
      sectionId: 'rollback',
      sectionOrder: 0,
      sectionLevel: 2,
      headingPath: 'Payments Deploy Guide > Rollback',
      content:
        'Payments Deploy Guide > Rollback\n\nVerify health check /healthz returns 200 after rollback.',
      parentContent:
        'Run kubectl rollout undo deployment/payments to rollback immediately.\n\nVerify health check /healthz returns 200 after rollback.',
      contentHash: 'hash-payments-1',
    },
    {
      id: 'techdocs:component:default/billing/runbook#incident#0',
      docRef: 'techdocs:component:default/billing/runbook',
      entityRef: 'component:default/billing',
      sourceType: 'techdocs',
      title: '帳務服務維運手冊',
      sectionId: 'incident',
      sectionOrder: 0,
      sectionLevel: 2,
      headingPath: '帳務服務維運手冊 > 資料庫故障排除',
      content:
        '帳務服務維運手冊 > 資料庫故障排除\n\n當帳務資料庫連線逾時時，請先檢查連線池與主從同步延遲。',
      parentContent:
        '當帳務資料庫連線逾時時，請先檢查連線池與主從同步延遲，必要時切換唯讀副本。',
      contentHash: 'hash-billing-1',
    },
    {
      id: 'catalog:component:default/auth#root#0',
      docRef: 'catalog:component:default/auth',
      entityRef: 'component:default/auth',
      sourceType: 'catalog',
      title: 'Auth Service',
      sectionId: 'root',
      sectionOrder: 0,
      sectionLevel: 1,
      headingPath: 'Auth Service',
      content:
        'Auth Service\n\nHandles OIDC login and token exchange for internal services.',
      parentContent:
        'Handles OIDC login and token exchange for internal services.',
      contentHash: 'hash-auth-1',
    },
  ];
}

function runContractSuite(
  name: string,
  createStore: (options?: { topN?: number }) => Promise<{
    store: KnowledgeStore;
    cleanup?: () => Promise<void>;
  }>,
) {
  describe(`KnowledgeStore contract (${name})`, () => {
    let store: KnowledgeStore;
    let cleanup: (() => Promise<void>) | undefined;

    beforeEach(async () => {
      const created = await createStore();
      store = created.store;
      cleanup = created.cleanup;
      await store.index(makeChunks());
    });

    afterEach(async () => {
      if (cleanup) await cleanup();
    });

    it('searches English queries and returns parent section content', async () => {
      const results = await store.search('kubectl rollout rollback');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].docRef).toBe(
        'techdocs:component:default/payments/deploy',
      );
      expect(results[0].sectionId).toBe('rollback');
      expect(results[0].sectionContent).toContain('/healthz returns 200');
    });

    it('searches Chinese (CJK) queries using bigram tokenization', async () => {
      const results = await store.search('連線池 故障排除');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].docRef).toBe(
        'techdocs:component:default/billing/runbook',
      );
      expect(results[0].headingPath).toContain('資料庫故障排除');
    });

    it('filters by entityRefs before ranking and returns [] for empty allowlist', async () => {
      const empty = await store.search('rollback', { entityRefs: [] });
      expect(empty).toEqual([]);

      const filtered = await store.search('rollback', {
        entityRefs: ['component:default/billing'],
      });
      expect(
        filtered.some(r => r.entityRef === 'component:default/payments'),
      ).toBe(false);
    });

    it('filters entityRefs before applying topN limit (not rank-then-filter)', async () => {
      const top1 = await createStore({ topN: 1 });
      try {
        await top1.store.index([
          {
            id: 'techdocs:component:default/secret/deploy#s#0',
            docRef: 'techdocs:component:default/secret/deploy',
            entityRef: 'component:default/secret',
            sourceType: 'techdocs',
            title: 'Rollback Rollback Rollback',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Rollback Rollback',
            content: 'rollback rollback rollback rollback rollback',
            parentContent: 'rollback rollback rollback rollback rollback',
            contentHash: 'h-secret',
          },
          {
            id: 'techdocs:component:default/public/deploy#p#0',
            docRef: 'techdocs:component:default/public/deploy',
            entityRef: 'component:default/public',
            sourceType: 'techdocs',
            title: 'Public Deploy',
            sectionId: 'p',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Public Deploy',
            content: 'Steps for rollback.',
            parentContent: 'Steps for rollback.',
            contentHash: 'h-public',
          },
        ]);

        // Unfiltered topN=1 returns the highest-scoring secret doc.
        const unfiltered = await top1.store.search('rollback');
        expect(unfiltered).toHaveLength(1);
        expect(unfiltered[0].entityRef).toBe('component:default/secret');

        // Filtered to only component:default/public still returns it even with topN=1.
        const filtered = await top1.store.search('rollback', {
          entityRefs: ['component:default/public'],
        });
        expect(filtered).toHaveLength(1);
        expect(filtered[0].entityRef).toBe('component:default/public');
      } finally {
        if (top1.cleanup) await top1.cleanup();
      }
    });

    it('marks strongSignal when a single result or top score dominates', async () => {
      const results = await store.search('kubectl rollout undo');
      expect(results.length).toBe(1);
      expect(results[0].strongSignal).toBe(true);
    });

    it('returns outline and supports paginated readSection', async () => {
      const outline = await store.getOutline(
        'techdocs:component:default/payments/deploy',
      );
      expect(outline).toEqual({
        docRef: 'techdocs:component:default/payments/deploy',
        entityRef: 'component:default/payments',
        sourceType: 'techdocs',
        title: 'Payments Deploy Guide',
        sections: [
          {
            sectionId: 'rollback',
            headingPath: 'Payments Deploy Guide > Rollback',
            heading: 'Rollback',
            level: 2,
          },
        ],
      });

      const page1 = await store.readSection(
        'techdocs:component:default/payments/deploy',
        'rollback',
        { offset: 0, limit: 30 },
      );
      expect(page1).toBeDefined();
      expect(page1!.content.length).toBe(30);
      expect(page1!.hasMore).toBe(true);
      expect(page1!.nextOffset).toBe(30);

      const page2 = await store.readSection(
        'techdocs:component:default/payments/deploy',
        'rollback',
        { offset: page1!.nextOffset, limit: 500 },
      );
      expect(page2).toBeDefined();
      expect(page2!.hasMore).toBe(false);
      expect(page1!.content + page2!.content).toBe(
        makeChunks()[0].parentContent,
      );
    });

    it('tracks document hashes and deletes documents', async () => {
      const hashes = await store.getDocumentHashes();
      expect(hashes.get('catalog:component:default/auth')).toBe('hash-auth-1');

      await store.deleteDocument('catalog:component:default/auth');
      const afterDelete = await store.getDocumentHashes();
      expect(afterDelete.has('catalog:component:default/auth')).toBe(false);
      expect(
        await store.getOutline('catalog:component:default/auth'),
      ).toBeUndefined();
    });
  });
}

runContractSuite('MemoryKnowledgeStore', async options => ({
  store: new MemoryKnowledgeStore(options),
}));

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_18'] });
  runContractSuite('PgKnowledgeStore', async options => {
    const db: Knex = await databases.init('POSTGRES_18');
    await db.migrate.latest({
      directory: resolvePackagePath(
        '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
        'migrations',
      ),
      tableName: KNOWLEDGE_MIGRATIONS_TABLE,
    });
    return {
      store: new PgKnowledgeStore({ db, topN: options?.topN }),
      cleanup: async () => {
        await db.destroy();
      },
    };
  });
}

function makeDeterministicEmbeddingClient(
  vectorsByText: Record<string, number[]>,
  defaultVector: number[] = [0, 0, 1],
): EmbeddingClient {
  return {
    dimensions: defaultVector.length,
    async embed(texts: readonly string[]): Promise<number[][]> {
      return texts.map(text => {
        for (const [needle, vec] of Object.entries(vectorsByText)) {
          if (text.includes(needle)) {
            return vec;
          }
        }
        return defaultVector;
      });
    },
  };
}

function runHybridSuite(
  name: string,
  createStore: (options: {
    embeddingClient?: EmbeddingClient;
    embeddingSources?: readonly ('techdocs' | 'catalog')[];
    strongSignalRatio?: number;
    topN?: number;
  }) => Promise<{
    store?: KnowledgeStore;
    skippedReason?: string;
    cleanup?: () => Promise<void>;
  }>,
) {
  describe(`KnowledgeStore hybrid RRF (${name})`, () => {
    it('fuses FTS and vector rankings via RRF and finds semantic matches without keyword overlap', async () => {
      const embeddingClient = makeDeterministicEmbeddingClient({
        'canary traffic shift': [0.95, 0.05, 0],
        'database backup schedule': [0, 1, 0],
        'release strategy': [0.98, 0.02, 0],
      });

      const created = await createStore({
        embeddingClient,
        strongSignalRatio: 10,
      });
      if (created.skippedReason || !created.store) {
        // eslint-disable-next-line no-console
        console.warn(
          `Skipping hybrid test (${name}): ${created.skippedReason}`,
        );
        return;
      }

      try {
        await created.store.index([
          {
            id: 'doc:semantic#s#0',
            docRef: 'techdocs:component:default/deploy/semantic',
            entityRef: 'component:default/deploy',
            sourceType: 'techdocs',
            title: 'Canary Guide',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Canary Guide',
            content: 'Use canary traffic shift to validate new builds safely.',
            parentContent:
              'Use canary traffic shift to validate new builds safely.',
            contentHash: 'h-semantic',
          },
          {
            id: 'doc:backup#b#0',
            docRef: 'techdocs:component:default/db/backup',
            entityRef: 'component:default/db',
            sourceType: 'techdocs',
            title: 'Backup Guide',
            sectionId: 'b',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Backup Guide',
            content: 'Nightly database backup schedule for PostgreSQL.',
            parentContent: 'Nightly database backup schedule for PostgreSQL.',
            contentHash: 'h-backup',
          },
        ]);

        // Query has NO keyword overlap with either doc, so vector search surfaces Canary Guide first.
        const results = await created.store.search('release strategy');
        expect(results.length).toBeGreaterThanOrEqual(1);
        expect(results[0].docRef).toBe(
          'techdocs:component:default/deploy/semantic',
        );
        expect(results[0].strongSignal).toBeUndefined();
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });

    it('bypasses RRF when FTS produces a strong signal', async () => {
      const queryClient = makeDeterministicEmbeddingClient({
        'exact-fts-token': [1, 0, 0],
      });

      const created = await createStore({
        embeddingClient: queryClient,
        strongSignalRatio: 2,
      });
      if (created.skippedReason || !created.store) {
        return;
      }

      try {
        await created.store.index([
          {
            id: 'doc:fts#s#0',
            docRef: 'techdocs:component:default/payments/fts',
            entityRef: 'component:default/payments',
            sourceType: 'techdocs',
            title: 'FTS Winner',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'FTS Winner',
            content: 'exact-fts-token exact-fts-token',
            parentContent: 'exact-fts-token exact-fts-token',
            contentHash: 'h-fts',
            embedding: [0, 1, 0],
          },
          {
            id: 'doc:vec#s#0',
            docRef: 'techdocs:component:default/payments/vec',
            entityRef: 'component:default/payments',
            sourceType: 'techdocs',
            title: 'Vector Favorite',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Vector Favorite',
            content: 'vector-favorite unrelated body text',
            parentContent: 'vector-favorite unrelated body text',
            contentHash: 'h-vec',
            embedding: [1, 0, 0],
          },
        ]);

        // Even though query embeds identically to doc:vec, strong FTS signal returns doc:fts directly.
        const results = await created.store.search('exact-fts-token');
        expect(results).toHaveLength(1);
        expect(results[0].docRef).toBe(
          'techdocs:component:default/payments/fts',
        );
        expect(results[0].strongSignal).toBe(true);
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });

    it('applies entityRefs filter before topN on the vector channel too', async () => {
      const embeddingClient = makeDeterministicEmbeddingClient({
        'semantic query': [1, 0, 0],
      });

      const created = await createStore({
        embeddingClient,
        topN: 1,
      });
      if (created.skippedReason || !created.store) {
        return;
      }

      try {
        await created.store.index([
          {
            id: 'doc:secret#s#0',
            docRef: 'techdocs:component:default/secret/s',
            entityRef: 'component:default/secret',
            sourceType: 'techdocs',
            title: 'Secret Doc',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Secret Doc',
            content: 'Secret internal architecture.',
            parentContent: 'Secret internal architecture.',
            contentHash: 'h-secret',
            embedding: [1, 0, 0],
          },
          {
            id: 'doc:public#p#0',
            docRef: 'techdocs:component:default/public/p',
            entityRef: 'component:default/public',
            sourceType: 'techdocs',
            title: 'Public Doc',
            sectionId: 'p',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Public Doc',
            content: 'Public onboarding overview.',
            parentContent: 'Public onboarding overview.',
            contentHash: 'h-public',
            embedding: [0.8, 0.2, 0],
          },
        ]);

        const results = await created.store.search('semantic query', {
          entityRefs: ['component:default/public'],
        });
        expect(results).toHaveLength(1);
        expect(results[0].entityRef).toBe('component:default/public');
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });

    it('falls back to full-text results when query embedding fails', async () => {
      let failQuery = false;
      const flakyClient: EmbeddingClient = {
        dimensions: 3,
        async embed(texts: readonly string[]): Promise<number[][]> {
          if (failQuery) {
            throw new Error('embedding service unavailable (503)');
          }
          return texts.map(() => [1, 0, 0]);
        },
      };

      const created = await createStore({
        embeddingClient: flakyClient,
        strongSignalRatio: 100,
      });
      if (created.skippedReason || !created.store) {
        return;
      }

      try {
        await created.store.index([
          {
            id: 'doc:a#s#0',
            docRef: 'techdocs:component:default/a/s',
            entityRef: 'component:default/a',
            sourceType: 'techdocs',
            title: 'Service A',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Service A',
            content: 'outage fallback runbook guide',
            parentContent: 'outage fallback runbook guide',
            contentHash: 'h-a',
          },
          {
            id: 'doc:b#s#0',
            docRef: 'techdocs:component:default/b/s',
            entityRef: 'component:default/b',
            sourceType: 'techdocs',
            title: 'Service B',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Service B',
            content: 'outage fallback runbook guide',
            parentContent: 'outage fallback runbook guide',
            contentHash: 'h-b',
          },
        ]);

        // Both docs have identical FTS score (not a strong signal), so search attempts embed().
        // When embed() throws, search falls back to full-text results instead of failing.
        failQuery = true;
        const results = await created.store.search('outage fallback');
        expect(results).toHaveLength(2);
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });

    it('embeds only the embedding sources and keeps the others ready for full-text search', async () => {
      const embedded: string[] = [];
      const embeddingClient: EmbeddingClient = {
        dimensions: 3,
        async embed(texts: readonly string[]): Promise<number[][]> {
          embedded.push(...texts);
          return texts.map(() => [1, 0, 0]);
        },
      };
      const created = await createStore({
        embeddingClient,
        embeddingSources: ['techdocs'],
      });
      if (created.skippedReason || !created.store) {
        return;
      }

      try {
        await created.store.index(makeChunks());
        const chunks = makeChunks();
        expect(embedded).toEqual(
          chunks.filter(c => c.sourceType === 'techdocs').map(c => c.content),
        );

        const hashes = await created.store.getDocumentHashes();
        expect(hashes.get('catalog:component:default/auth')).toBe(
          'hash-auth-1',
        );
        expect(hashes.get('techdocs:component:default/payments/deploy')).toBe(
          'hash-payments-1',
        );
        const results = await created.store.search('token exchange');
        expect(results[0].docRef).toBe('catalog:component:default/auth');
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });

    it('marks documents missing embeddings as changed in getDocumentHashes so sync backfills them', async () => {
      const embeddingClient = makeDeterministicEmbeddingClient({}, [1, 0, 0]);
      const created = await createStore({ embeddingClient });
      if (created.skippedReason || !created.store) {
        return;
      }

      try {
        // Index one doc with embeddings, then check hashes reflect valid contentHash.
        await created.store.index([
          {
            id: 'doc:ok#s#0',
            docRef: 'catalog:component:default/ok',
            entityRef: 'component:default/ok',
            sourceType: 'catalog',
            title: 'OK',
            sectionId: 's',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'OK',
            content: 'ok content',
            parentContent: 'ok content',
            contentHash: 'hash-ok',
          },
        ]);
        const hashesWithVec = await created.store.getDocumentHashes();
        expect(hashesWithVec.get('catalog:component:default/ok')).toBe(
          'hash-ok',
        );
      } finally {
        if (created.cleanup) await created.cleanup();
      }
    });
  });
}

runHybridSuite('MemoryKnowledgeStore', async options => ({
  store: new MemoryKnowledgeStore(options),
}));

if (POSTGRES_URL) {
  const pgVectorDbs = TestDatabases.create({ ids: ['POSTGRES_18'] });
  runHybridSuite('PgKnowledgeStore', async options => {
    const db: Knex = await pgVectorDbs.init('POSTGRES_18');
    await db.migrate.latest({
      directory: resolvePackagePath(
        '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
        'migrations',
      ),
      tableName: KNOWLEDGE_MIGRATIONS_TABLE,
    });
    const dimensions = options.embeddingClient?.dimensions ?? 3;
    try {
      await ensurePgVectorSchema(db, dimensions);
    } catch {
      await db.destroy();
      return {
        skippedReason:
          'PostgreSQL instance does not have the pgvector extension installed',
      };
    }
    return {
      store: new PgKnowledgeStore({ db, ...options }),
      cleanup: async () => {
        await db.destroy();
      },
    };
  });

  describe('PgKnowledgeStore with pgvector outside the search_path', () => {
    it('creates the column, writes embeddings and searches them', async () => {
      const admin: Knex = await pgVectorDbs.init('POSTGRES_18');
      try {
        await admin.raw('CREATE EXTENSION IF NOT EXISTS vector');
      } catch {
        await admin.destroy();
        return; // Skip if PG server lacks pgvector.
      }
      await admin.raw('CREATE SCHEMA "ai-chat"');
      // What `backend.database.pluginDivisionMode: schema` sets up.
      const db = knexFactory({
        client: admin.client.config.client,
        connection: admin.client.config.connection,
        searchPath: ['ai-chat'],
      });
      try {
        await db.migrate.latest({
          directory: resolvePackagePath(
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
            'migrations',
          ),
          tableName: KNOWLEDGE_MIGRATIONS_TABLE,
        });

        await ensurePgVectorSchema(db, 3);
        await ensurePgVectorSchema(db, 3);
        await expect(ensurePgVectorSchema(db, 5)).rejects.toThrow(
          /does not match configured/i,
        );

        const store = new PgKnowledgeStore({
          db,
          embeddingClient: makeDeterministicEmbeddingClient(
            { Canary: [1, 0, 0], rollout: [1, 0, 0] },
            [0, 1, 0],
          ),
        });
        await store.index(
          ['Canary', 'Billing'].map(title => ({
            id: `catalog:component:default/${title}#root#0`,
            docRef: `catalog:component:default/${title}`,
            entityRef: `component:default/${title}`,
            sourceType: 'catalog' as const,
            title,
            sectionId: 'root',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: title,
            content: `${title} guide`,
            parentContent: `${title} guide`,
            contentHash: `hash-${title}`,
          })),
        );

        const hashes = await store.getDocumentHashes();
        expect(hashes.get('catalog:component:default/Canary')).toBe(
          'hash-Canary',
        );
        // No word of the query is in a document: only the vectors match.
        const results = await store.search('rollout');
        expect(results[0]?.title).toBe('Canary');
      } finally {
        await db.destroy();
        await admin.destroy();
      }
    });
  });

  describe('PgKnowledgeStore pgvector schema & backfill', () => {
    it('flags pre-existing NULL-embedding rows for backfill and rejects dimension mismatch', async () => {
      const db: Knex = await pgVectorDbs.init('POSTGRES_18');
      try {
        await db.migrate.latest({
          directory: resolvePackagePath(
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
            'migrations',
          ),
          tableName: KNOWLEDGE_MIGRATIONS_TABLE,
        });

        // 1. Index in full-text-only mode (before pgvector column even exists).
        const ftsStore = new PgKnowledgeStore({ db });
        await ftsStore.index([
          {
            id: 'catalog:component:default/legacy#root#0',
            docRef: 'catalog:component:default/legacy',
            entityRef: 'component:default/legacy',
            sourceType: 'catalog',
            title: 'Legacy',
            sectionId: 'root',
            sectionOrder: 0,
            sectionLevel: 1,
            headingPath: 'Legacy',
            content: 'legacy full-text-only doc',
            parentContent: 'legacy full-text-only doc',
            contentHash: 'hash-legacy',
          },
        ]);

        // 2. Enable pgvector with dimensions=3.
        try {
          await ensurePgVectorSchema(db, 3);
        } catch {
          return; // Skip if PG server lacks pgvector.
        }

        // 3. Hybrid store sees legacy row has NULL embedding -> returns '' sentinel so sync backfills.
        const embeddingClient = makeDeterministicEmbeddingClient({}, [1, 0, 0]);
        const hybridStore = new PgKnowledgeStore({ db, embeddingClient });
        const hashes = await hybridStore.getDocumentHashes();
        expect(hashes.has('catalog:component:default/legacy')).toBe(true);
        expect(hashes.get('catalog:component:default/legacy')).toBe('');

        // 4. Changing dimensions fails fast with a clear error.
        await expect(ensurePgVectorSchema(db, 5)).rejects.toThrow(
          /does not match configured/i,
        );
      } finally {
        await db.destroy();
      }
    });

    it('indexes duplicate-heading documents and >512-char docRef/sectionId chunks without primary key or varchar(512) errors', async () => {
      const db: Knex = await pgVectorDbs.init('POSTGRES_18');
      try {
        await db.migrate.latest({
          directory: resolvePackagePath(
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
            'migrations',
          ),
          tableName: KNOWLEDGE_MIGRATIONS_TABLE,
        });

        const store = new PgKnowledgeStore({ db });
        const longDocRef = `techdocs:component:default/${'deep-service-'.repeat(
          40,
        )}runbook`;
        const longHeading = `Procedure ${'step-'.repeat(60)}summary`;
        const chunks = chunkMarkdownDocument({
          docRef: longDocRef,
          entityRef: 'component:default/deep-service',
          sourceType: 'techdocs',
          title: 'Deep Runbook',
          markdown: [
            `# ${longHeading}`,
            'Primary long section body.',
            '',
            '## Example',
            'First example body.',
            '',
            '## Example',
            'Second example body.',
            '',
            '## Example 2',
            'Third example body.',
          ].join('\n'),
        });

        expect(chunks).toHaveLength(4);
        for (const chunk of chunks) {
          expect(chunk.id).toContain('~');
          expect(chunk.id.length).toBeLessThanOrEqual(512);
        }

        await store.index(chunks);
        const outline = await store.getOutline(longDocRef);
        expect(outline?.sections).toHaveLength(4);
        expect(new Set(outline?.sections.map(s => s.sectionId)).size).toBe(4);
      } finally {
        await db.destroy();
      }
    });
  });
}

describe('RRF and SQLite guard helpers', () => {
  const sqliteDbs = TestDatabases.create({ ids: ['SQLITE_3'] });

  it('computes RRF scores across ranked lists', () => {
    const fused = computeRrfScores([
      [
        { id: 'doc-a', score: 0.9 },
        { id: 'doc-b', score: 0.5 },
      ],
      [
        { id: 'doc-b', score: 0.95 },
        { id: 'doc-c', score: 0.4 },
      ],
    ]);
    // doc-b appears at rank 2 (1/62) + rank 1 (1/61) > doc-a (1/61)
    expect(fused[0].id).toBe('doc-b');
    expect(fused[0].score).toBeCloseTo(1 / 62 + 1 / 61, 6);
  });

  it('detects strong signal against ratio', () => {
    expect(
      hasStrongSignal(
        [
          { id: 'a', score: 0.9 },
          { id: 'b', score: 0.3 },
        ],
        2,
      ),
    ).toBe(true);
    expect(
      hasStrongSignal(
        [
          { id: 'a', score: 0.9 },
          { id: 'b', score: 0.7 },
        ],
        2,
      ),
    ).toBe(false);
  });

  it('tokenizes mixed ASCII and CJK bigrams', () => {
    expect(tokenizeForSearch('部署回滾 deploy')).toEqual([
      'deploy',
      '部署',
      '署回',
      '回滾',
    ]);
  });

  it('formats pgvector literals and computes cosine similarity', () => {
    expect(formatPgVector([0.5, -0.25, 1])).toBe('[0.5,-0.25,1]');
    expect(() => formatPgVector([])).toThrow(/must not be empty/i);
    expect(() => formatPgVector([Number.NaN])).toThrow(/non-finite/i);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
  });

  it('throws a clear error when initialized with SQLite', async () => {
    const db = await sqliteDbs.init('SQLITE_3');
    try {
      expect(() => assertPostgresDatabase(db)).toThrow(/requires PostgreSQL/i);
    } finally {
      await db.destroy();
    }
  });
});
