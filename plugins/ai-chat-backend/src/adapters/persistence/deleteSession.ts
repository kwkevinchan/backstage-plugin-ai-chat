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
  ACTIVE_DELEGATION_STATUSES,
  DelegationAlreadyActive,
  RunAlreadyActive,
  SessionNotFound,
} from '../../domain';
import { releaseAttachmentObjects } from './attachmentRows';

/** How often a delete starts over when a run is inserted while it locks. */
export const DELETE_ATTEMPTS = 8;

/** Rolls the delete back so it can lock the new run before the session. */
export class DeleteRestart extends Error {
  constructor() {
    super('A run was inserted while the session was being deleted');
    this.name = 'DeleteRestart';
  }
}

/** Deletes the objects of deleted images, after the transaction commits. */
export type ReleasedObjects = {
  deleteReleased(keys: string[]): Promise<void>;
};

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
        const tree = await collectSessionTree(trx, sessionId);
        if (!tree) throw new SessionNotFound(sessionId);
        const held = await lockRunsForSessions(trx, tree.allIds);
        for (const id of [...tree.allIds].sort()) {
          const locked = await trx('sessions')
            .where({ id })
            .forUpdate()
            .first('id');
          if (!locked && id === sessionId) {
            throw new SessionNotFound(sessionId);
          }
        }
        const nowTree = await collectSessionTree(trx, sessionId);
        if (!nowTree || !sameIds(tree.allIds, nowTree.allIds)) {
          throw new DeleteRestart();
        }
        const now = await runIdsForSessions(trx, tree.allIds);
        if (!sameIds(held, now)) throw new DeleteRestart();
        const active = await trx('runs')
          .whereIn('active_session_id', tree.allIds)
          .first('id');
        if (active) throw new RunAlreadyActive(sessionId);
        if (await hasActiveDelegation(trx, tree.allIds)) {
          throw new DelegationAlreadyActive(sessionId);
        }
        const keys: string[] = [];
        const releaseTime = clock.now();
        for (const id of tree.bottomUpIds) {
          keys.push(
            ...(await releaseAttachmentObjects(
              trx,
              { sessionId: id },
              releaseTime,
            )),
          );
        }
        for (const id of tree.bottomUpIds) {
          const count = await trx('sessions').where({ id }).delete();
          if (count === 0 && id === sessionId) {
            throw new SessionNotFound(sessionId);
          }
        }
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

type SessionTree = {
  allIds: string[];
  bottomUpIds: string[];
  descendantIds: string[];
};

export async function collectSessionTree(
  trx: Knex.Transaction,
  rootSessionId: string,
): Promise<SessionTree | undefined> {
  const root = await trx('sessions')
    .where({ id: rootSessionId })
    .first<{ id: string }>('id');
  if (!root) return undefined;

  return {
    allIds: [rootSessionId],
    bottomUpIds: [rootSessionId],
    descendantIds: [],
  };
}

async function lockRunsForSessions(
  trx: Knex.Transaction,
  sessionIds: readonly string[],
): Promise<string[]> {
  const ids = await runIdsForSessions(trx, sessionIds);
  for (const id of ids) {
    await trx('runs').where({ id }).forUpdate().first('id');
  }
  return ids;
}

export async function runIdsForSessions(
  trx: Knex.Transaction,
  sessionIds: readonly string[],
): Promise<string[]> {
  if (sessionIds.length === 0) return [];
  const rows: { id: string }[] = await trx('runs')
    .whereIn('session_id', [...sessionIds])
    .orderBy('id', 'asc')
    .select('id');
  return rows.map(row => row.id);
}

export function sameIds(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

export function isDeadlock(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '40P01'
  );
}

export async function hasActiveDelegation(
  trx: Knex.Transaction,
  sessionIds: readonly string[],
  updatedSince?: string,
): Promise<boolean> {
  if (sessionIds.length === 0) return false;
  const query = trx('delegation_records')
    .whereIn('session_id', [...sessionIds])
    .whereIn('status', ACTIVE_DELEGATION_STATUSES);
  if (updatedSince !== undefined) {
    query.andWhere('updated_at', '>=', updatedSince);
  }
  const active = await query.first('id');
  return Boolean(active);
}
