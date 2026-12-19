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
import { createDb } from '../../__testUtils__';
import { KnexAsyncTaskWatchRepository } from './KnexAsyncTaskWatchRepository';
import { KnexAttachmentStore } from './KnexAttachmentStore';
import { KnexSessionRepository } from './KnexSessionRepository';
import { rollbackPast } from './migrationTestUtils';

describe('KnexAsyncTaskWatchRepository and async_task_watches migration', () => {
  const migrationConfig = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };
  const NOW = new Date('2026-06-01T00:00:00.000Z');
  const clock = { now: () => NOW };

  it('migrates up/down, enforces conditional claimNotification, expires old rows, and cascades on session delete', async () => {
    const db = await createDb();
    try {
      await db.migrate.latest(migrationConfig);
      expect(await db.schema.hasTable('async_task_watches')).toBe(true);

      let seq = 0;
      const ids = { next: () => `id-${++seq}` };
      const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const attachments = new KnexAttachmentStore(db, clock, ids);
      const sessions = new KnexSessionRepository(
        db,
        clock,
        ids,
        logger,
        attachments,
      );
      const repo = new KnexAsyncTaskWatchRepository(db);

      const s1 = await sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        title: 'Deploy check',
      });
      const s2 = await sessions.create({
        ownerRef: 'user:default/bob',
        agentId: 'default',
      });

      const t0 = '2026-06-01T00:00:00.000Z';
      await repo.recordDispatch({
        sessionId: s1.id,
        taskId: 'wf-1',
        sourceId: 'temporal',
        ownerRef: s1.ownerRef,
        ids: { workflowId: 'wf-1', runId: 'run-1', namespace: 'default' },
        dispatchedAt: t0,
        nextCheckAt: t0,
      });
      const due = await repo.listDue({ now: t0, limit: 10 });
      expect(due).toHaveLength(1);
      expect(due[0]).toMatchObject({
        sessionId: s1.id,
        taskId: 'wf-1',
        sourceId: 'temporal',
        ownerRef: 'user:default/alice',
        ids: { workflowId: 'wf-1', runId: 'run-1', namespace: 'default' },
        dispatchedAt: t0,
      });

      // Rescheduling moves it out of due until the new timestamp and persists updated ids.
      const t1 = '2026-06-01T00:01:00.000Z';
      await repo.scheduleNextCheck({
        sessionId: s1.id,
        taskId: 'wf-1',
        dispatchedAt: t0,
        checkedAt: t0,
        nextCheckAt: t1,
        ids: { workflowId: 'wf-1', runId: 'run-1b', namespace: 'default' },
      });
      expect(await repo.listDue({ now: t0, limit: 10 })).toHaveLength(0);
      const dueAfterReschedule = await repo.listDue({ now: t1, limit: 10 });
      expect(dueAfterReschedule).toHaveLength(1);
      expect(dueAfterReschedule[0].ids).toEqual({
        workflowId: 'wf-1',
        runId: 'run-1b',
        namespace: 'default',
      });

      // Only one of two concurrent claimNotification calls succeeds.
      const [first, second] = await Promise.all([
        repo.claimNotification({
          sessionId: s1.id,
          taskId: 'wf-1',
          dispatchedAt: t0,
          status: 'completed',
          notifiedAt: t1,
        }),
        repo.claimNotification({
          sessionId: s1.id,
          taskId: 'wf-1',
          dispatchedAt: t0,
          status: 'completed',
          notifiedAt: t1,
        }),
      ]);
      expect([first, second].filter(Boolean)).toHaveLength(1);
      expect(
        await repo.listDue({ now: '2026-06-02T00:00:00.000Z', limit: 10 }),
      ).toEqual([]);

      // Re-dispatching the same taskId overwrites ids/timestamps and clears notification state.
      const t2 = '2026-06-01T02:00:00.000Z';
      await repo.recordDispatch({
        sessionId: s1.id,
        taskId: 'wf-1',
        sourceId: 'temporal',
        ownerRef: s1.ownerRef,
        ids: { workflowId: 'wf-1', runId: 'run-2' },
        dispatchedAt: t2,
        nextCheckAt: t2,
      });

      // Stale mutations from an older dispatch (t0) must not affect the newer dispatch (t2).
      await repo.scheduleNextCheck({
        sessionId: s1.id,
        taskId: 'wf-1',
        dispatchedAt: t0,
        checkedAt: t2,
        nextCheckAt: '2026-06-01T03:00:00.000Z',
        ids: { workflowId: 'wf-1', runId: 'stale-run' },
      });
      expect(
        await repo.claimNotification({
          sessionId: s1.id,
          taskId: 'wf-1',
          dispatchedAt: t0,
          status: 'failed',
          notifiedAt: t2,
        }),
      ).toBe(false);
      await repo.delete(s1.id, 'wf-1', t0);

      const redispatched = await repo.listDue({ now: t2, limit: 10 });
      expect(redispatched).toHaveLength(1);
      expect(redispatched[0]).toMatchObject({
        sessionId: s1.id,
        taskId: 'wf-1',
        ids: { workflowId: 'wf-1', runId: 'run-2' },
        dispatchedAt: t2,
        nextCheckAt: t2,
      });
      const rawRow = await db('async_task_watches')
        .where({ session_id: s1.id, task_id: 'wf-1' })
        .first();
      expect(rawRow).toMatchObject({
        last_checked_at: null,
        terminal_status: null,
        notified_at: null,
        summarized_at: null,
      });
      expect(
        await repo.claimNotification({
          sessionId: s1.id,
          taskId: 'wf-1',
          dispatchedAt: t2,
          status: 'completed',
          notifiedAt: t2,
        }),
      ).toBe(true);

      // Deleting with matching dispatchedAt removes the row.
      await repo.delete(s1.id, 'wf-1', t2);
      expect(
        await db('async_task_watches').where({
          session_id: s1.id,
          task_id: 'wf-1',
        }),
      ).toHaveLength(0);

      // Old unnotified row is deleted by deleteExpired.
      await repo.recordDispatch({
        sessionId: s1.id,
        taskId: 'wf-old',
        sourceId: 'temporal',
        ownerRef: s1.ownerRef,
        ids: { workflowId: 'wf-old', runId: 'r-old' },
        dispatchedAt: '2026-05-01T00:00:00.000Z',
        nextCheckAt: '2026-05-01T00:00:00.000Z',
      });
      expect(await repo.deleteExpired('2026-05-15T00:00:00.000Z')).toBe(1);

      // consecutiveFailures persists via scheduleNextCheck and resets on re-dispatch or success.
      await repo.recordDispatch({
        sessionId: s1.id,
        taskId: 'wf-fail-count',
        sourceId: 'temporal',
        ownerRef: s1.ownerRef,
        ids: { workflowId: 'wf-fail-count', runId: 'r-f' },
        dispatchedAt: t0,
        nextCheckAt: t0,
      });
      await repo.scheduleNextCheck({
        sessionId: s1.id,
        taskId: 'wf-fail-count',
        dispatchedAt: t0,
        checkedAt: t0,
        nextCheckAt: t1,
        consecutiveFailures: 3,
      });
      const failedList = await repo.listDue({ now: t1, limit: 10 });
      expect(failedList).toHaveLength(1);
      expect(failedList[0].consecutiveFailures).toBe(3);

      await repo.scheduleNextCheck({
        sessionId: s1.id,
        taskId: 'wf-fail-count',
        dispatchedAt: t0,
        checkedAt: t1,
        nextCheckAt: t2,
        consecutiveFailures: 0,
      });
      const resetList = await repo.listDue({ now: t2, limit: 10 });
      expect(resetList[0].consecutiveFailures).toBe(0);

      // deleteAll clears every watch row regardless of age or notification state.
      expect(await repo.deleteAll()).toBeGreaterThanOrEqual(1);
      expect(await db('async_task_watches')).toHaveLength(0);

      // Deleting a session cascades to its watch rows.
      await repo.recordDispatch({
        sessionId: s2.id,
        taskId: 'wf-cascade',
        sourceId: 'temporal',
        ownerRef: s2.ownerRef,
        ids: { workflowId: 'wf-cascade', runId: 'r-c' },
        dispatchedAt: t0,
        nextCheckAt: t0,
      });
      await sessions.delete(s2.id);
      const remaining = await db('async_task_watches').where({
        session_id: s2.id,
      });
      expect(remaining).toHaveLength(0);

      expect(
        await db.schema.hasColumn('async_task_watches', 'consecutive_failures'),
      ).toBe(true);
      await rollbackPast(
        db,
        migrationConfig,
        '20260120000000_async_task_watch_failures.js',
      );
      expect(
        await db.schema.hasColumn('async_task_watches', 'consecutive_failures'),
      ).toBe(false);
      await rollbackPast(
        db,
        migrationConfig,
        '20260119000000_async_task_watches.js',
      );
      expect(await db.schema.hasTable('async_task_watches')).toBe(false);
    } finally {
      await db.destroy();
    }
  });
});
