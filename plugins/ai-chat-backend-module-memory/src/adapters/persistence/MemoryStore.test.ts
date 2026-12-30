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
import { LlmMemoryOrganizer } from '../../application/organizeMemories';
import { MemoryMemoryStore } from '../inMemory/MemoryMemoryStore';
import { addDays, computeMemoryRevision } from '../../domain/memory';
import type { MemoryClock, MemoryStore } from '../../application/ports';
import {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
} from './PgMemoryStore';
import { ensureMemoryPgVectorSchema } from './pgMemoryVectorSchema';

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

    it('applyOrganization enforces merge/rewrite/delete rules, chained merges, survival after apply, and conflict semantics', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        if (!store.applyOrganization) {
          throw new Error('expected applyOrganization on store');
        }

        // 1. Create memories across different timestamps, sources, kinds, sessions, runs.
        const m1 = await store.upsert(alice, {
          id: 'org-1',
          content: 'Prefers TypeScript',
          source: 'stated',
          kind: 'long_term',
          sourceSessionId: 'sess-early',
          sourceRunId: 'run-early',
        });
        clock.advanceDays(2);
        const m2 = await store.upsert(alice, {
          id: 'org-2',
          content: 'Also prefers strict TS',
          source: 'inferred',
          kind: 'short_term',
          sourceSessionId: 'sess-later',
          sourceRunId: 'run-later',
        });
        clock.advanceDays(3);
        // Bump usage on org-2 so it has higher useCount and later lastUsedAt than org-1.
        await store.recordUsage(alice, ['org-2']);
        await store.recordUsage(alice, ['org-2']);

        // Short-term pair to verify short_term + short_term keeps latest expiresAt.
        clock.advanceDays(1);
        const s1 = await store.upsert(alice, {
          id: 'st-merge-1',
          content: 'Debugging checkout API',
          source: 'inferred',
          kind: 'short_term',
        });
        clock.advanceDays(5);
        const s2 = await store.upsert(alice, {
          id: 'st-merge-2',
          content: 'Debugging checkout API latency',
          source: 'inferred',
          kind: 'short_term',
        });

        // Stated + stated pair -> stays stated.
        const p1 = await store.upsert(alice, {
          id: 'stated-1',
          content: 'Uses dark theme',
          source: 'stated',
          kind: 'long_term',
        });
        clock.advanceDays(1);
        const p2 = await store.upsert(alice, {
          id: 'stated-2',
          content: 'Prefers high contrast dark theme',
          source: 'stated',
          kind: 'long_term',
        });

        // Rewrite & delete targets.
        const rw = await store.upsert(alice, {
          id: 'rw-1',
          content: 'Very verbose note about PostgreSQL migrations and backups',
          source: 'stated',
          kind: 'long_term',
          sourceSessionId: 'sess-rw',
          sourceRunId: 'run-rw',
        });
        const del = await store.upsert(alice, {
          id: 'del-1',
          content: 'Obsolete temporary note',
          source: 'inferred',
          kind: 'short_term',
        });

        if (
          m1.status !== 'stored' ||
          m2.status !== 'stored' ||
          s1.status !== 'stored' ||
          s2.status !== 'stored' ||
          p1.status !== 'stored' ||
          p2.status !== 'stored' ||
          rw.status !== 'stored' ||
          del.status !== 'stored'
        ) {
          throw new Error('expected all memories stored');
        }

        // Advance clock so `now` differs from all existing lastUsedAt timestamps.
        const org2Before = (await store.list(alice)).find(
          x => x.id === 'org-2',
        )!;
        const rwBefore = (await store.list(alice)).find(x => x.id === 'rw-1')!;
        clock.advanceDays(4);

        const applyRes = await store.applyOrganization(alice, [
          {
            type: 'merge',
            content: 'Prefers strict TypeScript',
            sources: [
              {
                id: 'org-2',
                revision: computeMemoryRevision(m2.memory.content),
              },
              {
                id: 'org-1',
                revision: computeMemoryRevision(m1.memory.content),
              },
            ],
          },
          {
            type: 'merge',
            content: 'Debugging checkout API latency issues',
            sources: [
              {
                id: 'st-merge-1',
                revision: computeMemoryRevision(s1.memory.content),
              },
              {
                id: 'st-merge-2',
                revision: computeMemoryRevision(s2.memory.content),
              },
            ],
          },
          {
            type: 'merge',
            content: 'Prefers high-contrast dark theme',
            sources: [
              {
                id: 'stated-1',
                revision: computeMemoryRevision(p1.memory.content),
              },
              {
                id: 'stated-2',
                revision: computeMemoryRevision(p2.memory.content),
              },
            ],
          },
          {
            type: 'rewrite',
            content: 'Handles PostgreSQL migrations',
            sources: [
              {
                id: 'rw-1',
                revision: computeMemoryRevision(rw.memory.content),
              },
            ],
          },
          {
            type: 'delete',
            sources: [
              {
                id: 'del-1',
                revision: computeMemoryRevision(del.memory.content),
              },
            ],
          },
        ]);
        expect(applyRes).toEqual({ status: 'applied' });

        const after = await store.list(alice);
        const byId = new Map(after.map(x => [x.id, x]));

        // Merged result survives apply (no accidental cascade delete) & absorbed row removed.
        const mergedMixed = byId.get('org-1')!;
        expect(mergedMixed).toBeDefined();
        expect(byId.has('org-2')).toBe(false);
        expect(mergedMixed.content).toBe('Prefers strict TypeScript');
        expect(mergedMixed.createdAt.toISOString()).toBe(
          m1.memory.createdAt.toISOString(),
        );
        expect(mergedMixed.sourceSessionId).toBe('sess-early');
        expect(mergedMixed.sourceRunId).toBe('run-early');
        // stated + inferred -> inferred; long_term + short_term -> long_term (expiresAt undefined)
        expect(mergedMixed.source).toBe('inferred');
        expect(mergedMixed.kind).toBe('long_term');
        expect(mergedMixed.expiresAt).toBeUndefined();
        expect(mergedMixed.mergedFromIds).toEqual(['org-2']);
        expect(mergedMixed.useCount).toBe(org2Before.useCount);
        // lastUsedAt takes max of sources, NOT current clock!
        expect(mergedMixed.lastUsedAt.toISOString()).toBe(
          org2Before.lastUsedAt.toISOString(),
        );

        // short_term + short_term stays short_term with latest expiresAt.
        const mergedShort = byId.get('st-merge-1')!;
        expect(mergedShort).toBeDefined();
        expect(mergedShort.kind).toBe('short_term');
        expect(mergedShort.expiresAt?.toISOString()).toBe(
          s2.memory.expiresAt?.toISOString(),
        );

        // stated + stated stays stated.
        const mergedStated = byId.get('stated-1')!;
        expect(mergedStated).toBeDefined();
        expect(mergedStated.source).toBe('stated');

        // Rewrite updates ONLY content + search index; all other fields preserved!
        const rewritten = byId.get('rw-1')!;
        expect(rewritten.content).toBe('Handles PostgreSQL migrations');
        expect(rewritten.lastUsedAt.toISOString()).toBe(
          rwBefore.lastUsedAt.toISOString(),
        );
        expect(rewritten.useCount).toBe(rwBefore.useCount);
        expect(rewritten.kind).toBe(rwBefore.kind);
        expect(rewritten.source).toBe(rwBefore.source);
        expect(rewritten.sourceSessionId).toBe('sess-rw');
        expect(rewritten.sourceRunId).toBe('run-rw');
        expect(await store.search(alice, 'backups')).toHaveLength(0);
        expect(await store.search(alice, 'migrations')).toHaveLength(1);

        // Delete removed del-1.
        expect(byId.has('del-1')).toBe(false);

        // 2. Chained merges accumulate mergedFromIds; deleting an absorbed original cascades.
        const third = await store.upsert(alice, {
          id: 'org-3',
          content: 'Prefers TypeScript 5',
          source: 'stated',
          kind: 'long_term',
        });
        if (third.status !== 'stored') throw new Error('expected stored');
        const chainRes = await store.applyOrganization(alice, [
          {
            type: 'merge',
            content: 'Prefers strict TypeScript 5',
            sources: [
              {
                id: 'org-1',
                revision: computeMemoryRevision(mergedMixed.content),
              },
              {
                id: 'org-3',
                revision: computeMemoryRevision(third.memory.content),
              },
            ],
          },
        ]);
        expect(chainRes).toEqual({ status: 'applied' });
        const chained = (await store.list(alice)).find(x => x.id === 'org-1')!;
        expect(chained.mergedFromIds.sort()).toEqual(['org-2', 'org-3']);
        // Deleting previously absorbed org-2 still cascades to remove chained result!
        expect(await store.delete(alice, 'org-2')).toBe(true);
        expect((await store.list(alice)).some(x => x.id === 'org-1')).toBe(
          false,
        );

        // 3. Only useCount / lastUsedAt / kind changed -> NOT a conflict!
        const usageMem = await store.upsert(alice, {
          id: 'usage-ok',
          content: 'Uses Kubernetes daily',
          source: 'inferred',
          kind: 'short_term',
        });
        if (usageMem.status !== 'stored') throw new Error('expected stored');
        const usageRev = computeMemoryRevision(usageMem.memory.content);
        clock.advanceDays(1);
        await store.recordUsage(alice, ['usage-ok']);
        await store.recordUsage(alice, ['usage-ok']);
        await store.recordUsage(alice, ['usage-ok']); // promotes to long_term!
        const usageApply = await store.applyOrganization(alice, [
          {
            type: 'rewrite',
            content: 'Uses Kubernetes every day',
            sources: [{ id: 'usage-ok', revision: usageRev }],
          },
        ]);
        expect(usageApply).toEqual({ status: 'applied' });
        const afterUsageApply = (await store.list(alice)).find(
          x => x.id === 'usage-ok',
        )!;
        expect(afterUsageApply.kind).toBe('long_term');
        expect(afterUsageApply.useCount).toBe(3);

        // Re-submitting the already-applied change returns conflict (never double-applies).
        const replayRes = await store.applyOrganization(alice, [
          {
            type: 'rewrite',
            content: 'Uses Kubernetes every day',
            sources: [{ id: 'usage-ok', revision: usageRev }],
          },
        ]);
        expect(replayRes).toEqual({ status: 'conflict', conflictIndices: [0] });

        // 4. One conflict in a batch rolls back ALL changes (nothing mutated).
        const c1 = await store.upsert(alice, {
          id: 'atomic-1',
          content: 'Atomic item one',
          source: 'stated',
        });
        const c2 = await store.upsert(alice, {
          id: 'atomic-2',
          content: 'Atomic item two',
          source: 'stated',
        });
        if (c1.status !== 'stored' || c2.status !== 'stored') {
          throw new Error('expected stored');
        }
        const staleRev = computeMemoryRevision(c2.memory.content);
        await store.update(alice, 'atomic-2', {
          content: 'Atomic item two edited elsewhere',
        });
        const conflictRes = await store.applyOrganization(alice, [
          {
            type: 'delete',
            sources: [
              {
                id: 'atomic-1',
                revision: computeMemoryRevision(c1.memory.content),
              },
            ],
          },
          {
            type: 'rewrite',
            content: 'Should conflict',
            sources: [{ id: 'atomic-2', revision: staleRev }],
          },
        ]);
        expect(conflictRes).toEqual({
          status: 'conflict',
          conflictIndices: [1],
        });
        // atomic-1 was NOT deleted!
        expect((await store.list(alice)).some(x => x.id === 'atomic-1')).toBe(
          true,
        );

        // 5. Expired short-term memory counts as a conflict.
        const exp = await store.upsert(alice, {
          id: 'exp-1',
          content: 'Short-lived note',
          source: 'inferred',
          kind: 'short_term',
        });
        if (exp.status !== 'stored') throw new Error('expected stored');
        const expRev = computeMemoryRevision(exp.memory.content);
        clock.advanceDays(35);
        expect(
          await store.applyOrganization(alice, [
            {
              type: 'delete',
              sources: [{ id: 'exp-1', revision: expRev }],
            },
          ]),
        ).toEqual({ status: 'conflict', conflictIndices: [0] });

        // 6. Another user's memory id cannot be touched (returns conflict, untouched).
        const bobMem = await store.upsert(bob, {
          id: 'bob-secret-1',
          content: 'Bob private preference',
          source: 'stated',
        });
        if (bobMem.status !== 'stored') throw new Error('expected stored');
        expect(
          await store.applyOrganization(alice, [
            {
              type: 'delete',
              sources: [
                {
                  id: 'bob-secret-1',
                  revision: computeMemoryRevision(bobMem.memory.content),
                },
              ],
            },
          ]),
        ).toEqual({ status: 'conflict', conflictIndices: [0] });
        expect((await store.list(bob)).map(x => x.id)).toContain(
          'bob-secret-1',
        );
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('expireAll removes the expired short-term memories of every user and keeps the rest', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        for (const user of [alice, bob]) {
          await store.upsert(user, {
            id: `${user}-old`,
            content: 'Old short-term note',
            source: 'inferred',
          });
          await store.upsert(user, {
            id: `${user}-long`,
            content: 'Always answer in English',
            source: 'stated',
          });
        }
        clock.advanceDays(20);
        await store.upsert(alice, {
          id: 'alice-new',
          content: 'Newer unrelated reminder',
          source: 'inferred',
        });
        expect(await store.expireAll!()).toBe(0);

        clock.advanceDays(15);
        expect(await store.expireAll!()).toBe(2);
        expect(await store.expireAll!()).toBe(0);

        const idsOf = async (user: string) =>
          (await store.list(user)).map(m => m.id).sort();
        expect(await idsOf(alice)).toEqual(['alice-new', `${alice}-long`]);
        expect(await idsOf(bob)).toEqual([`${bob}-long`]);
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('gives an organized memory the source and kind that the preview showed', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        const kinds = ['long_term', 'short_term'] as const;
        const sources = ['stated', 'inferred'] as const;
        const all = kinds.flatMap(kind =>
          sources.map(source => ({ kind, source })),
        );
        // Every pair of source and kind merged, and every one rewritten.
        const cases = [
          ...all.flatMap(a => all.map(b => [a, b])),
          ...all.map(a => [a]),
        ];
        for (const [index, records] of cases.entries()) {
          const user = `user:default/case-${index}`;
          for (const [i, record] of records.entries()) {
            await store.upsert(user, {
              id: `case-${index}-${i}`,
              content: `Original memory ${i}`,
              ...record,
            });
          }
          const organizer = new LlmMemoryOrganizer({
            textGenerator: {
              generateText: async () =>
                JSON.stringify({
                  changes: [
                    {
                      type: records.length > 1 ? 'merge' : 'rewrite',
                      sources: records.map((_, i) => i + 1),
                      content: 'Organized memory',
                      reason: 'Shorter',
                    },
                  ],
                }),
            },
          });
          const { changes } = await organizer.preview(await store.list(user));
          expect(changes).toHaveLength(1);
          const [change] = changes;
          if (change.type === 'delete') throw new Error('expected content');

          await store.applyOrganization!(user, changes);

          expect(await store.list(user)).toEqual([
            expect.objectContaining({
              content: 'Organized memory',
              ...change.result,
            }),
          ]);
        }
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('enforces orthogonal pinned rules, never auto-pins inferred memories on promotion, and supports excludeIds in search', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        // Default stated is unpinned; explicit pinned: true allowed for long_term.
        const sUnpinned = await store.upsert(alice, {
          id: 'lt-unpinned',
          content: 'Prefers PostgreSQL indexes for search',
          source: 'stated',
        });
        const sPinned = await store.upsert(alice, {
          id: 'lt-pinned',
          content: 'Pinned PostgreSQL preference',
          source: 'stated',
          pinned: true,
        });
        if (sUnpinned.status !== 'stored' || sPinned.status !== 'stored') {
          throw new Error('expected stored');
        }
        expect(sUnpinned.memory.pinned).toBe(false);
        expect(sPinned.memory.pinned).toBe(true);

        // Short-term cannot be pinned on upsert or update.
        await expect(
          store.upsert(alice, {
            content: 'Temp note',
            source: 'stated',
            kind: 'short_term',
            pinned: true,
          }),
        ).rejects.toThrow(/long_term/i);

        // Demoting pinned long_term to short_term automatically clears pinned.
        const demoted = await store.update(alice, 'lt-pinned', {
          kind: 'short_term',
        });
        expect(demoted?.kind).toBe('short_term');
        expect(demoted?.pinned).toBe(false);

        await expect(
          store.update(alice, 'lt-pinned', { pinned: true }),
        ).rejects.toThrow(/long_term/i);

        // Promote back to long_term and pin again.
        const rePinned = await store.update(alice, 'lt-pinned', {
          kind: 'long_term',
          pinned: true,
        });
        expect(rePinned?.pinned).toBe(true);

        // Inferred short_term promoted to long_term via recordUsage stays pinned: false.
        const inf = await store.upsert(alice, {
          id: 'inf-promoted',
          content: 'Uses PostgreSQL logical replication',
          source: 'inferred',
        });
        if (inf.status !== 'stored') throw new Error('expected stored');
        expect(inf.memory.pinned).toBe(false);
        await store.recordUsage(alice, ['inf-promoted']);
        await store.recordUsage(alice, ['inf-promoted']);
        await store.recordUsage(alice, ['inf-promoted']);
        const promoted = (await store.list(alice)).find(
          m => m.id === 'inf-promoted',
        );
        expect(promoted?.kind).toBe('long_term');
        expect(promoted?.pinned).toBe(false);

        // Recall Pool search with excludeIds skips Core IDs while still finding unpinned long_term.
        const recalled = await store.search(alice, 'PostgreSQL', {
          excludeIds: ['lt-pinned'],
        });
        expect(recalled.map(m => m.id)).not.toContain('lt-pinned');
        expect(recalled.map(m => m.id)).toEqual(
          expect.arrayContaining(['lt-unpinned', 'inf-promoted']),
        );
      } finally {
        if (cleanup) await cleanup();
      }
    });

    it('ranks search candidates by 3D weighted score (relevance, recencyDecay, importance) with deterministic id tie-breaking', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { store, cleanup } = await createStore({ clock });
      try {
        // Older inferred short-term memory matching "kubernetes".
        await store.upsert(alice, {
          id: 'old-inferred',
          content: 'Uses kubernetes cluster',
          source: 'inferred',
          kind: 'short_term',
        });

        // Advance 25 days (near half-life): create fresh stated long-term memory with identical lexical relevance.
        clock.advanceDays(25);
        await store.upsert(alice, {
          id: 'fresh-stated',
          content: 'Uses kubernetes cluster daily',
          source: 'stated',
          kind: 'long_term',
        });

        const results = await store.search(alice, 'kubernetes');
        expect(results[0].id).toBe('fresh-stated');
      } finally {
        if (cleanup) await cleanup();
      }
    });
  });
}

runMemoryStoreContractSuite('MemoryMemoryStore', async options => ({
  store: new MemoryMemoryStore(options),
}));

describe('MemoryMemoryStore optional embedding RRF & graceful FTS degradation', () => {
  it('fuses semantic vector hits with FTS via RRF and degrades cleanly to pure FTS when embed throws', async () => {
    const user = 'user:default/alice';
    let failEmbed = false;
    const embeddingClient = {
      dimensions: 3,
      embed: jest.fn(async (texts: readonly string[]) => {
        if (failEmbed) {
          throw new Error('embedding endpoint timeout');
        }
        return texts.map(text => {
          const lower = text.toLowerCase();
          if (lower.includes('k8s') || lower.includes('orchestrator')) {
            return [1, 0, 0];
          }
          if (lower.includes('database') || lower.includes('postgres')) {
            return [0, 1, 0];
          }
          return [0, 0, 1];
        });
      }),
    };

    const store = new MemoryMemoryStore({ embeddingClient });
    await store.upsert(user, {
      id: 'semantic-k8s',
      content: 'Manages production k8s clusters',
      source: 'stated',
    });
    await store.upsert(user, {
      id: 'lexical-db',
      content: 'Prefers PostgreSQL database tooling',
      source: 'stated',
    });

    // Pure semantic query ("orchestrator") has zero FTS token overlap with "k8s",
    // yet vector similarity >= 0.35 retrieves it via RRF!
    const hybrid = await store.search(user, 'orchestrator');
    expect(hybrid.map(m => m.id)).toEqual(['semantic-k8s']);

    // When embedding fails, search degrades gracefully to pure FTS without throwing!
    failEmbed = true;
    const degraded = await store.search(user, 'PostgreSQL');
    expect(degraded.map(m => m.id)).toEqual(['lexical-db']);
  });
});

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_18'] });
  runMemoryStoreContractSuite('PgMemoryStore', async options => {
    const db: Knex = await databases.init('POSTGRES_18');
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

  describe('PgMemoryStore with pgvector outside the search_path', () => {
    it('creates the column and the HNSW index, writes embeddings and searches them', async () => {
      const user = 'user:default/alice';
      const admin: Knex = await databases.init('POSTGRES_18');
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
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
            'migrations',
          ),
          tableName: MEMORY_MIGRATIONS_TABLE,
        });

        await ensureMemoryPgVectorSchema(db, 3);
        await ensureMemoryPgVectorSchema(db, 3);
        await expect(ensureMemoryPgVectorSchema(db, 5)).rejects.toThrow(
          /does not match configured/i,
        );
        const indexes = await db.raw(
          "SELECT 1 FROM pg_indexes WHERE schemaname = 'ai-chat' AND indexname = 'ai_chat_user_memories_embedding_hnsw_idx'",
        );
        expect(indexes.rows).toHaveLength(1);

        const store = new PgMemoryStore({
          db,
          embeddingClient: {
            dimensions: 3,
            embed: async texts =>
              texts.map(text =>
                /k8s|orchestrator/i.test(text) ? [1, 0, 0] : [0, 1, 0],
              ),
          },
        });
        await store.upsert(user, {
          id: 'semantic-k8s',
          content: 'Manages production k8s clusters',
          source: 'stated',
        });
        // No word of the query is in the memory: only the vectors match.
        const results = await store.search(user, 'orchestrator');
        expect(results.map(m => m.id)).toEqual(['semantic-k8s']);
      } finally {
        await db.destroy();
        await admin.destroy();
      }
    });
  });

  describe('PgMemoryStore FOR UPDATE row-locking guarantees', () => {
    const alice = 'user:default/alice';

    async function initPgStore(options?: {
      maxMemoriesPerUser?: number;
      clock?: MemoryClock;
    }) {
      const db: Knex = await databases.init('POSTGRES_18');
      await db.migrate.latest({
        directory: resolvePackagePath(
          '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
          'migrations',
        ),
        tableName: MEMORY_MIGRATIONS_TABLE,
      });
      return {
        db,
        store: new PgMemoryStore({ db, ...options }),
      };
    }

    it('recordUsage blocks on FOR UPDATE and preserves concurrent promotion to long_term', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { db, store } = await initPgStore({ clock });
      try {
        const res = await store.upsert(alice, {
          id: 'pg-lock-usage-1',
          content: 'Short-term memory being promoted concurrently',
          source: 'inferred',
          kind: 'short_term',
        });
        expect(res.status).toBe('stored');

        // Hold an exclusive row lock on a separate connection and promote to long_term without committing yet.
        const trx = await db.transaction();
        try {
          await trx('ai_chat_user_memories')
            .where({ user_ref: alice, id: 'pg-lock-usage-1' })
            .forUpdate()
            .first();
          await trx('ai_chat_user_memories')
            .where({ user_ref: alice, id: 'pg-lock-usage-1' })
            .update({ kind: 'long_term', expires_at: null });

          let settled = false;
          const usagePromise = store
            .recordUsage(alice, ['pg-lock-usage-1'])
            .then(() => {
              settled = true;
            });

          await new Promise(resolve => setTimeout(resolve, 150));
          expect(settled).toBe(false);

          await trx.commit();
          await usagePromise;
          expect(settled).toBe(true);
        } catch (err) {
          await trx.rollback();
          throw err;
        }

        const updated = (await store.list(alice)).find(
          m => m.id === 'pg-lock-usage-1',
        );
        expect(updated).toBeDefined();
        expect(updated!.kind).toBe('long_term');
        expect(updated!.expiresAt).toBeUndefined();
        expect(updated!.useCount).toBe(1);
      } finally {
        await db.destroy();
      }
    });

    it('compactForSlot blocks on FOR UPDATE and does not evict a row concurrently promoted to long_term', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { db, store } = await initPgStore({
        clock,
        maxMemoriesPerUser: 1,
      });
      try {
        const res = await store.upsert(alice, {
          id: 'pg-lock-slot-1',
          content: 'Only slot memory being promoted concurrently',
          source: 'inferred',
          kind: 'short_term',
        });
        expect(res.status).toBe('stored');

        // Hold an exclusive row lock on a separate connection and promote to long_term without committing yet.
        const trx = await db.transaction();
        try {
          await trx('ai_chat_user_memories')
            .where({ user_ref: alice, id: 'pg-lock-slot-1' })
            .forUpdate()
            .first();
          await trx('ai_chat_user_memories')
            .where({ user_ref: alice, id: 'pg-lock-slot-1' })
            .update({ kind: 'long_term', expires_at: null });

          let settled = false;
          const upsertPromise = store
            .upsert(alice, {
              content: 'Competing memory triggering compactForSlot',
              source: 'stated',
            })
            .then(result => {
              settled = true;
              return result;
            });

          await new Promise(resolve => setTimeout(resolve, 150));
          expect(settled).toBe(false);

          await trx.commit();
          const upsertResult = await upsertPromise;
          expect(settled).toBe(true);
          expect(upsertResult.status).toBe('rejected_full');
        } catch (err) {
          await trx.rollback();
          throw err;
        }

        const remaining = await store.list(alice);
        expect(remaining).toHaveLength(1);
        expect(remaining[0].id).toBe('pg-lock-slot-1');
        expect(remaining[0].kind).toBe('long_term');
        expect(remaining[0].expiresAt).toBeUndefined();
      } finally {
        await db.destroy();
      }
    });

    it('applyOrganization rolls back the entire transaction if a database error occurs mid-batch', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { db, store } = await initPgStore({ clock });
      try {
        const m1 = await store.upsert(alice, {
          id: 'pg-rb-1',
          content: 'First item to delete',
          source: 'stated',
        });
        const m2 = await store.upsert(alice, {
          id: 'pg-rb-2',
          content: 'Second item that will trigger error',
          source: 'stated',
        });
        if (m1.status !== 'stored' || m2.status !== 'stored') {
          throw new Error('expected stored');
        }

        await db.raw(`
          CREATE OR REPLACE FUNCTION fail_on_pg_rb_2_update() RETURNS trigger AS $$
          BEGIN
            IF NEW.id = 'pg-rb-2' THEN
              RAISE EXCEPTION 'simulated database failure';
            END IF;
            RETURN NEW;
          END;
          $$ LANGUAGE plpgsql;
        `);
        await db.raw(`
          CREATE TRIGGER trg_fail_pg_rb_2
          BEFORE UPDATE ON ai_chat_user_memories
          FOR EACH ROW EXECUTE FUNCTION fail_on_pg_rb_2_update();
        `);

        await expect(
          store.applyOrganization(alice, [
            {
              type: 'delete',
              sources: [
                {
                  id: 'pg-rb-1',
                  revision: computeMemoryRevision(m1.memory.content),
                },
              ],
            },
            {
              type: 'rewrite',
              content: 'Updated second item',
              sources: [
                {
                  id: 'pg-rb-2',
                  revision: computeMemoryRevision(m2.memory.content),
                },
              ],
            },
          ]),
        ).rejects.toThrow(/simulated database failure/);

        // Neither row was mutated because the transaction rolled back.
        const remaining = await store.list(alice);
        expect(remaining.map(m => m.id).sort()).toEqual(['pg-rb-1', 'pg-rb-2']);
        expect(remaining.find(m => m.id === 'pg-rb-2')?.content).toBe(
          'Second item that will trigger error',
        );
      } finally {
        await db.destroy();
      }
    });

    it('migration 20260125000000_memory_pinned backfills stated long_term as pinned=true and leaves inferred as pinned=false', async () => {
      const db: Knex = await databases.init('POSTGRES_18');
      try {
        const migrationsDir = resolvePackagePath(
          '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
          'migrations',
        );
        // Run only the initial migration first, seed pre-upgrade rows, then run the pinned migration.
        await db.migrate.up({
          directory: migrationsDir,
          tableName: MEMORY_MIGRATIONS_TABLE,
          name: '20260101000000_memory_init.js',
        });

        const now = new Date('2026-01-01T00:00:00.000Z');
        await db('ai_chat_user_memories').insert([
          {
            id: 'mig-stated-lt',
            user_ref: alice,
            content: 'Stated long-term',
            source: 'stated',
            kind: 'long_term',
            created_at: now,
            last_used_at: now,
            expires_at: null,
            use_count: 1,
            merged_from_ids: '[]',
            search_tokens: 'stated long term',
            search_tsv: db.raw("to_tsvector('simple', 'stated long term')"),
          },
          {
            id: 'mig-inferred-lt',
            user_ref: alice,
            content: 'Inferred promoted long-term',
            source: 'inferred',
            kind: 'long_term',
            created_at: now,
            last_used_at: now,
            expires_at: null,
            use_count: 4,
            merged_from_ids: '[]',
            search_tokens: 'inferred promoted long term',
            search_tsv: db.raw(
              "to_tsvector('simple', 'inferred promoted long term')",
            ),
          },
          {
            id: 'mig-inferred-st',
            user_ref: alice,
            content: 'Inferred short-term',
            source: 'inferred',
            kind: 'short_term',
            created_at: now,
            last_used_at: now,
            expires_at: null,
            use_count: 0,
            merged_from_ids: '[]',
            search_tokens: 'inferred short term',
            search_tsv: db.raw("to_tsvector('simple', 'inferred short term')"),
          },
        ]);

        await db.migrate.latest({
          directory: migrationsDir,
          tableName: MEMORY_MIGRATIONS_TABLE,
        });

        const rows = await db('ai_chat_user_memories')
          .where({ user_ref: alice })
          .select('id', 'pinned')
          .orderBy('id', 'asc');
        expect(rows).toEqual([
          { id: 'mig-inferred-lt', pinned: false },
          { id: 'mig-inferred-st', pinned: false },
          { id: 'mig-stated-lt', pinned: true },
        ]);
      } finally {
        await db.destroy();
      }
    });

    it('serializes concurrent upserts per user with pg_advisory_xact_lock so maxMemoriesPerUser is never exceeded', async () => {
      const clock = new FakeClock('2026-01-01T00:00:00.000Z');
      const { db, store } = await initPgStore({
        clock,
        maxMemoriesPerUser: 5,
      });
      try {
        const results = await Promise.all(
          Array.from({ length: 12 }, (_, idx) =>
            store.upsert(alice, {
              id: `concurrent-${idx}`,
              content: `Unique durable preference number ${idx}`,
              source: 'stated',
              kind: 'long_term',
            }),
          ),
        );
        const stored = results.filter(r => r.status === 'stored');
        const rejected = results.filter(r => r.status === 'rejected_full');
        expect(stored).toHaveLength(5);
        expect(rejected).toHaveLength(7);
        expect(await store.list(alice)).toHaveLength(5);
      } finally {
        await db.destroy();
      }
    });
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
