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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import {
  DelegationAlreadyActive,
  RunAlreadyActive,
  SessionNotFound,
} from '../../domain';
import { releaseAttachmentObjects } from './attachmentRows';
import {
  DELETE_ATTEMPTS,
  DeleteRestart,
  hasActiveDelegation,
  isDeadlock,
  runIdsForSession,
  sameIds,
  type ReleasedObjects,
} from './sessionDeleteSupport';

/**
 * Deletes the session and, through the foreign keys, its runs, items,
 * queued messages and images.
 *
 * The runs are locked first (`FOR UPDATE`, one row at a time, in the order
 * of `id`), and the session after them. A plain `DELETE` locks the session
 * and only then the runs, which is the opposite of an append (the run, then
 * the session): each would wait for the lock the other holds. A run that is
 * inserted after the runs were locked makes this attempt roll back and
 * start over, so the session lock is never held while waiting for that run.
 * A run that has not ended, also one that started after the caller looked,
 * refuses the delete with `RunAlreadyActive`.
 */
export async function deleteSession(
  deps: { knex: Knex; clock: Clock; releasedObjects?: ReleasedObjects },
  sessionId: string,
): Promise<void> {
  const { knex, clock, releasedObjects } = deps;
  for (let attempt = 0; attempt < DELETE_ATTEMPTS; attempt++) {
    try {
      const released = await knex.transaction(async trx => {
        const existing = await trx('sessions')
          .where({ id: sessionId })
          .first<{ id: string }>('id');
        if (!existing) throw new SessionNotFound(sessionId);
        const held = await lockRunsForSession(trx, sessionId);
        const locked = await trx('sessions')
          .where({ id: sessionId })
          .forUpdate()
          .first('id');
        if (!locked) throw new SessionNotFound(sessionId);
        const now = await runIdsForSession(trx, sessionId);
        if (!sameIds(held, now)) throw new DeleteRestart();
        const active = await trx('runs')
          .where({ active_session_id: sessionId })
          .first('id');
        if (active) throw new RunAlreadyActive(sessionId);
        if (await hasActiveDelegation(trx, sessionId)) {
          throw new DelegationAlreadyActive(sessionId);
        }
        const releaseTime = clock.now();
        const keys = await releaseAttachmentObjects(
          trx,
          { sessionId },
          releaseTime,
        );
        const count = await trx('sessions').where({ id: sessionId }).delete();
        if (count === 0) throw new SessionNotFound(sessionId);
        return keys;
      });
      await releasedObjects?.deleteReleased(released);
      return;
    } catch (error) {
      if (
        attempt < DELETE_ATTEMPTS - 1 &&
        (error instanceof DeleteRestart || isDeadlock(error))
      ) {
        continue;
      }
      if (error instanceof DeleteRestart) {
        throw new RunAlreadyActive(sessionId);
      }
      throw error;
    }
  }
}

async function lockRunsForSession(
  trx: Knex.Transaction,
  sessionId: string,
): Promise<string[]> {
  const ids = await runIdsForSession(trx, sessionId);
  for (const id of ids) {
    await trx('runs').where({ id }).forUpdate().first('id');
  }
  return ids;
}
