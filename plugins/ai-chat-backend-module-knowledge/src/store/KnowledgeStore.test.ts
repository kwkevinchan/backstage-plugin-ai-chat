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
import type { Knex } from 'knex';
import { MemoryKnowledgeStore } from './MemoryKnowledgeStore';
import {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  assertPostgresDatabase,
} from './PgKnowledgeStore';
import { computeRrfScores, hasStrongSignal, tokenizeForSearch } from './rrf';
import type { KnowledgeChunk, KnowledgeStore } from './KnowledgeStore';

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
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_16'] });
  runContractSuite('PgKnowledgeStore', async options => {
    const db: Knex = await databases.init('POSTGRES_16');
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

  it('throws a clear error when initialized with SQLite', async () => {
    const db = await sqliteDbs.init('SQLITE_3');
    try {
      expect(() => assertPostgresDatabase(db)).toThrow(/requires PostgreSQL/i);
    } finally {
      await db.destroy();
    }
  });
});
