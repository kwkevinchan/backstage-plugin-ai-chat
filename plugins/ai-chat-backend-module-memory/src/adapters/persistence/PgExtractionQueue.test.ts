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
import { MEMORY_MIGRATIONS_TABLE } from './PgMemoryStore';
import { InMemoryExtractionQueue } from '../inMemory/InMemoryExtractionQueue';
import { PgExtractionQueue } from './PgExtractionQueue';
import type { MemoryExtractionQueue } from '../../application/ports';

const run = (id: string) => ({
  runId: `run-${id}`,
  sessionId: `session-${id}`,
  userRef: 'user:default/alice',
});

function runQueueContractSuite(
  name: string,
  createQueue: () => Promise<{
    queue: MemoryExtractionQueue;
    cleanup?: () => Promise<void>;
  }>,
) {
  describe(`MemoryExtractionQueue contract (${name})`, () => {
    let queue: MemoryExtractionQueue;
    let cleanup: (() => Promise<void>) | undefined;

    beforeEach(async () => {
      ({ queue, cleanup } = await createQueue());
    });

    afterEach(async () => {
      jest.restoreAllMocks();
      await cleanup?.();
    });

    const pendingIds = async (limit?: number) =>
      (await queue.listPending(limit)).map(item => item.runId);

    /** Enqueues one second after the previous one, so the order is known. */
    async function enqueueInOrder(...ids: string[]) {
      const start = Date.parse('2026-01-01T00:00:00.000Z');
      for (const [index, id] of ids.entries()) {
        jest.useFakeTimers({
          now: start + index * 1000,
          doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout'],
        });
        try {
          await queue.enqueue(run(id));
        } finally {
          jest.useRealTimers();
        }
      }
    }

    it('gives the pending runs oldest first, up to the limit', async () => {
      await enqueueInOrder('b', 'a', 'c');

      expect(await queue.listPending()).toEqual([
        {
          ...run('b'),
          enqueuedAt: new Date('2026-01-01T00:00:00.000Z'),
          attempts: 0,
        },
        {
          ...run('a'),
          enqueuedAt: new Date('2026-01-01T00:00:01.000Z'),
          attempts: 0,
        },
        {
          ...run('c'),
          enqueuedAt: new Date('2026-01-01T00:00:02.000Z'),
          attempts: 0,
        },
      ]);
      expect(await pendingIds(2)).toEqual(['run-b', 'run-a']);
    });

    it('keeps the first entry when the same run is queued again, also after it was processed', async () => {
      await queue.enqueue(run('a'));
      await queue.markFailed('run-a', 'model unavailable');
      await queue.enqueue({ ...run('a'), sessionId: 'another-session' });

      expect(await queue.listPending()).toEqual([
        expect.objectContaining({ ...run('a'), attempts: 1 }),
      ]);

      await queue.markProcessed('run-a');
      await queue.enqueue(run('a'));
      expect(await queue.listPending()).toEqual([]);
    });

    it('gives a failed run again until its third failure, and leaves the other runs alone', async () => {
      await enqueueInOrder('a', 'b');

      for (const attempts of [1, 2]) {
        await queue.markFailed('run-a', 'model unavailable');
        expect(await queue.listPending()).toEqual([
          expect.objectContaining({ runId: 'run-a', attempts }),
          expect.objectContaining({ runId: 'run-b', attempts: 0 }),
        ]);
      }

      await queue.markFailed('run-a', 'model unavailable');
      expect(await pendingIds()).toEqual(['run-b']);
    });
  });
}

runQueueContractSuite('InMemoryExtractionQueue', async () => ({
  queue: new InMemoryExtractionQueue(),
}));

const POSTGRES_URL =
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING;

if (POSTGRES_URL) {
  const databases = TestDatabases.create({ ids: ['POSTGRES_18'] });

  const createMigratedDb = async (): Promise<Knex> => {
    const db: Knex = await databases.init('POSTGRES_18');
    await db.migrate.latest({
      directory: resolvePackagePath(
        '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
        'migrations',
      ),
      tableName: MEMORY_MIGRATIONS_TABLE,
    });
    return db;
  };

  runQueueContractSuite('PgExtractionQueue', async () => {
    const db = await createMigratedDb();
    return {
      queue: new PgExtractionQueue(db),
      cleanup: async () => {
        await db.destroy();
      },
    };
  });

  describe('PgExtractionQueue cleanup', () => {
    it('purges the runs that were processed longer ago than the given days, and no pending run', async () => {
      const db = await createMigratedDb();
      try {
        const queue = new PgExtractionQueue(db);
        for (const id of ['old', 'recent', 'pending']) {
          await queue.enqueue(run(id));
        }
        await queue.markProcessed('run-old');
        await queue.markProcessed('run-recent');
        const daysAgo = (days: number) =>
          new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        await db('ai_chat_memory_extraction_queue')
          .where({ run_id: 'run-old' })
          .update({ processed_at: daysAgo(8) });
        await db('ai_chat_memory_extraction_queue')
          .where({ run_id: 'run-recent' })
          .update({ processed_at: daysAgo(6) });
        const storedIds = async () =>
          (
            await db('ai_chat_memory_extraction_queue')
              .select('run_id')
              .orderBy('run_id')
          ).map(row => row.run_id);

        // The default is seven days.
        expect(await queue.purgeProcessed()).toBe(1);
        expect(await storedIds()).toEqual(['run-pending', 'run-recent']);

        expect(await queue.purgeProcessed(5)).toBe(1);
        expect(await storedIds()).toEqual(['run-pending']);
      } finally {
        await db.destroy();
      }
    });

    it('also purges dead rows (processed_at IS NULL, attempts >= 3) older than cutoff while preserving recent or retryable rows', async () => {
      const db = await createMigratedDb();
      try {
        const queue = new PgExtractionQueue(db);
        for (const id of ['dead-old', 'dead-recent', 'retryable-old']) {
          await queue.enqueue(run(id));
        }
        for (let i = 0; i < 3; i++) {
          await queue.markFailed('run-dead-old', 'permanent failure');
          await queue.markFailed('run-dead-recent', 'permanent failure');
        }
        await queue.markFailed('run-retryable-old', 'transient failure');

        const daysAgo = (days: number) =>
          new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        await db('ai_chat_memory_extraction_queue')
          .whereIn('run_id', ['run-dead-old', 'run-retryable-old'])
          .update({ enqueued_at: daysAgo(10) });
        await db('ai_chat_memory_extraction_queue')
          .where({ run_id: 'run-dead-recent' })
          .update({ enqueued_at: daysAgo(2) });

        expect(await queue.purgeProcessed(7)).toBe(1);
        const remaining = (
          await db('ai_chat_memory_extraction_queue')
            .select('run_id')
            .orderBy('run_id')
        ).map(row => row.run_id);
        expect(remaining).toEqual(['run-dead-recent', 'run-retryable-old']);
      } finally {
        await db.destroy();
      }
    });
  });
}
