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
import { MemoryMemoryStore } from './MemoryMemoryStore';
import { addDays, type MemoryClock, type MemoryStore } from './MemoryStore';
import {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
} from './PgMemoryStore';

class FakeClock implements MemoryClock {
  private current: Date;
  constructor(initialIso: string = '2026-01-01T00:00:00.000Z') {
    this.current = new Date(initialIso);
  }
  now(): Date {
    return new Date(this.current.getTime());
  }
  advanceDays(days: number): void {
    this.current = addDays(this.current, days);
  }
}

function runMemoryStoreContractSuite(
  name: string,
  createStore: (options: {
    clock: MemoryClock;
    maxMemoriesPerUser?: number;
  }) => Promise<{ store: MemoryStore; cleanup?: () => Promise<void> }>,
) {
  describe(`MemoryStore contract (${name})`, () => {
    const alice = 'user:default/alice';
    const bob = 'user:default/bob';

    it('rejects empty userRef and enforces strict per-user isolation', async () => {
      const clock = new FakeClock();
      const { store, cleanup } = await createStore({ clock });
      try {
        await expect(
          store.upsert('', { content: 'hello', source: 'inferred' }),
        ).rejects.toThrow(/non-empty userRef/i);
        await expect(store.list('  ')).rejects.toThrow(/non-empty userRef/i);

        const aRes = await store.upsert(alice, {
          content: 'Alice prefers dark mode in Backstage',
          source: 'stated',
        });
        expect(aRes.status).toBe('stored');

        const bRes = await store.upsert(bob, {
          content: 'Bob prefers light mode in Backstage',
          source: 'stated',
        });
        expect(bRes.status).toBe('stored');

        expect((await store.list(alice)).map(m => m.userRef)).toEqual([alice]);
        expect((await store.search(alice, 'light')).length).toBe(0);
        expect((await store.search(alice, 'dark')).length).toBe(1);

        // Alice cannot delete Bob's memory.
        if (bRes.status !== 'stored') {
          throw new Error('expected Bob memory to be stored');
        }
        expect(await store.delete(alice, bRes.memory.id)).toBe(false);
        expect((await store.list(bob)).length).toBe(1);
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('manages short-term 30-day TTL, usage extension, 3-use promotion, and stated long-term', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        expect(store.capabilities.managesLifecycle).toBe(false);

        const stated = await store.upsert(alice, {
          content: 'Always answer in Traditional Chinese',
          source: 'stated',
        });
        expect(stated.status).toBe('stored');
        if (stated.status !== 'stored') return;
        expect(stated.memory.kind).toBe('long_term');
        expect(stated.memory.expiresAt).toBeUndefined();

        const shortA = await store.upsert(alice, {
          content: 'Currently debugging payments timeout',
          source: 'inferred',
        });
        const shortB = await store.upsert(alice, {
          content: 'Temporary notes about staging cluster',
          source: 'inferred',
        });
        expect(shortA.status).toBe('stored');
        expect(shortB.status).toBe('stored');
        if (shortA.status !== 'stored' || shortB.status !== 'stored') return;
        expect(shortA.memory.kind).toBe('short_term');
        expect(shortA.memory.expiresAt?.toISOString()).toBe(
          '2026-01-31T00:00:00.000Z',
        );

        // Advance 20 days and use shortA once -> extends TTL to day 50.
        clock.advanceDays(20);
        await store.recordUsage(alice, [shortA.memory.id]);

        // Advance 15 more days (day 35): shortB expires, shortA survives!
        clock.advanceDays(15);
        const expired = await store.expire(alice);
        expect(expired).toBe(1);
        const remaining = await store.list(alice);
        expect(remaining.map(m => m.id)).toContain(shortA.memory.id);
        expect(remaining.map(m => m.id)).not.toContain(shortB.memory.id);

        // Use shortA 2 more times (total 3) -> promotes to long_term!
        await store.recordUsage(alice, [shortA.memory.id]);
        await store.recordUsage(alice, [shortA.memory.id]);
        const afterPromo = (await store.list(alice)).find(
          m => m.id === shortA.memory.id,
        );
        expect(afterPromo?.kind).toBe('long_term');
        expect(afterPromo?.expiresAt).toBeUndefined();
        expect(afterPromo?.useCount).toBe(3);

        // Advance 100 days -> promoted and stated long-term memories never expire.
        clock.advanceDays(100);
        expect(await store.expire(alice)).toBe(0);
        expect((await store.list(alice)).length).toBe(2);
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('evicts LRU short-term first, merges near-duplicates, deletes merged lineage, and rejects when full of long-term', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({
        clock,
        maxMemoriesPerUser: 2,
      });
      try {
        // 1. Test near-duplicate merge + merged-id deletion.
        const dup1 = await store.upsert(alice, {
          id: 'dup-1',
          content: 'Prefers kubectl rollout status for payments',
          source: 'inferred',
        });
        clock.advanceDays(1);
        const dup2 = await store.upsert(alice, {
          id: 'dup-2',
          content: 'Prefers kubectl rollout status for payments service',
          source: 'inferred',
        });
        expect(dup1.status).toBe('stored');
        expect(dup2.status).toBe('stored');

        const compacted = await store.compact(alice);
        expect(compacted.merged).toBe(1);
        const afterMerge = await store.list(alice);
        expect(afterMerge).toHaveLength(1);
        expect(afterMerge[0].mergedFromIds).toContain('dup-1');

        // Deleting the absorbed original ID also deletes the merged record!
        expect(await store.delete(alice, 'dup-1')).toBe(true);
        expect(await store.list(alice)).toHaveLength(0);

        // 2. Test LRU short-term eviction when cap=2 is reached.
        await store.upsert(alice, {
          id: 'st-old',
          content: 'Alpha old short term note',
          source: 'inferred',
        });
        clock.advanceDays(1);
        await store.upsert(alice, {
          id: 'st-new',
          content: 'Beta fresh short term note',
          source: 'inferred',
        });
        clock.advanceDays(1);
        const third = await store.upsert(alice, {
          id: 'lt-1',
          content: 'Gamma long term preference',
          source: 'stated',
        });
        expect(third.status).toBe('stored');
        const idsAfterEvict = (await store.list(alice)).map(m => m.id);
        expect(idsAfterEvict).not.toContain('st-old');
        expect(idsAfterEvict).toContain('st-new');
        expect(idsAfterEvict).toContain('lt-1');

        // 3. Fill remaining slot with another long-term -> next upsert rejected_full (long-term never auto-deleted).
        clock.advanceDays(1);
        const fourth = await store.upsert(alice, {
          id: 'lt-2',
          content: 'Delta second long term preference',
          source: 'stated',
        });
        expect(fourth.status).toBe('stored');

        const fifth = await store.upsert(alice, {
          id: 'lt-3',
          content: 'Epsilon should be rejected',
          source: 'stated',
        });
        expect(fifth.status).toBe('rejected_full');
        expect((await store.list(alice)).map(m => m.id).sort()).toEqual([
          'lt-1',
          'lt-2',
        ]);

        // 4. Upserting identical normalized content updates existing instead of duplicating.
        const dedup = await store.upsert(alice, {
          content: '  gamma long term preference  ',
          source: 'stated',
        });
        expect(dedup.status).toBe('stored');
        expect((await store.list(alice)).length).toBe(2);
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('supports explicit kind on upsert, update() with search token re-indexing, length cap, and user isolation', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        // Explicit short_term on stated memory sets expiresAt.
        const created = await store.upsert(alice, {
          content: '我目前正在排查 payments-api 逾時問題',
          source: 'stated',
          kind: 'short_term',
        });
        expect(created.status).toBe('stored');
        if (created.status !== 'stored') return;
        expect(created.memory.source).toBe('stated');
        expect(created.memory.kind).toBe('short_term');
        expect(created.memory.expiresAt).toBeDefined();

        // Reject content over 500 chars on upsert and update.
        await expect(
          store.upsert(alice, {
            content: 'a'.repeat(501),
            source: 'stated',
          }),
        ).rejects.toThrow(/at most 500/i);
        await expect(
          store.update(alice, created.memory.id, { content: 'a'.repeat(501) }),
        ).rejects.toThrow(/at most 500/i);
        await expect(
          store.update(alice, created.memory.id, {}),
        ).rejects.toThrow(/at least one/i);

        // Bob cannot update Alice's memory.
        expect(
          await store.update(bob, created.memory.id, {
            content: 'Hijacked',
          }),
        ).toBeUndefined();

        // Updating content re-indexes search tokens and promoting to long_term clears expiresAt.
        clock.advanceDays(5);
        const updated = await store.update(alice, created.memory.id, {
          content: '偏好以繁體中文與 TypeScript 範例回覆',
          kind: 'long_term',
        });
        expect(updated).toBeDefined();
        expect(updated!.content).toBe('偏好以繁體中文與 TypeScript 範例回覆');
        expect(updated!.kind).toBe('long_term');
        expect(updated!.expiresAt).toBeUndefined();
        expect(await store.search(alice, 'payments-api')).toHaveLength(0);
        expect(await store.search(alice, '繁體中文')).toHaveLength(1);

        // Demoting long_term -> short_term assigns a fresh expiresAt.
        const demoted = await store.update(alice, created.memory.id, {
          kind: 'short_term',
        });
        expect(demoted?.kind).toBe('short_term');
        expect(demoted?.expiresAt).toBeDefined();

        // Expired short-term memory cannot be updated and returns undefined.
        clock.advanceDays(31);
        expect(
          await store.update(alice, created.memory.id, {
            content: 'Too late',
          }),
        ).toBeUndefined();

        // Non-existent id returns undefined.
        expect(
          await store.update(alice, 'does-not-exist', { content: 'x' }),
        ).toBeUndefined();
      } finally {
        if (cleanup) await cleanup();
      }
    });
  });
}

runMemoryStoreContractSuite('MemoryMemoryStore', async options => ({
  store: new MemoryMemoryStore(options),
}));

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_16'] });
  runMemoryStoreContractSuite('PgMemoryStore', async options => {
    const db: Knex = await databases.init('POSTGRES_16');
    await db.migrate.latest({
      directory: resolvePackagePath(
        '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
        'migrations',
      ),
      tableName: MEMORY_MIGRATIONS_TABLE,
    });
    return {
      store: new PgMemoryStore({ db, ...options }),
      cleanup: async () => {
        await db.destroy();
      },
    };
  });
}

describe('SQLite guard for memory module', () => {
  const sqliteDbs = TestDatabases.create({ ids: ['SQLITE_3'] });

  it('throws a clear error when initialized against SQLite', async () => {
    const db = await sqliteDbs.init('SQLITE_3');
    try {
      expect(() => assertPostgresMemoryDatabase(db)).toThrow(
        /requires PostgreSQL/i,
      );
    } finally {
      await db.destroy();
    }
  });
});
