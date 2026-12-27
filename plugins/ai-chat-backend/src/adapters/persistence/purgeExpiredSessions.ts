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

import type { Clock, IdGenerator } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import type { ExpiredSession, Logger } from '../../application/ports';
import { releaseAttachmentObjects } from './attachmentRows';
import { KnexItemLog } from './KnexItemLog';
import { KnexQueuedMessageRepository } from './KnexQueuedMessageRepository';
import { KnexRunRepository } from './KnexRunRepository';
import { isPostgres } from './postgres';
import {
  DELETE_ATTEMPTS,
  DeleteRestart,
  hasActiveDelegation,
  isDeadlock,
  runIdsForSession,
  sameIds,
  type ReleasedObjects,
} from './sessionDeleteSupport';
import { toSession, type SessionRow } from './sessionRows';

/** How many sessions past the retention one query of `purgeExpired` reads. */
const CANDIDATE_BATCH = 500;

/**
 * Deletes sessions last changed strictly before `olderThan`, except any
 * session that has an active run or active delegation (SE-05). Each session is
 * its own transaction, locking runs first (`id` order), then the session row.
 * On PostgreSQL a row another transaction holds is skipped (`SKIP LOCKED`),
 * so two purges do not delete one session twice and do not wait on each
 * other. A session whose delete fails is logged and left for the next purge;
 * the others are still deleted.
 *
 * With `keep`, the session is read in that transaction, after its rows are
 * locked, and given to `keep`; the row in `expired_sessions` is written there
 * too.
 */
export async function purgeExpiredSessions(
  deps: {
    knex: Knex;
    clock: Clock;
    ids: IdGenerator;
    logger: Logger;
    releasedObjects?: ReleasedObjects;
  },
  olderThan: Date,
  keep?: (expired: ExpiredSession) => Promise<string>,
  onResult?: (result: 'ok' | 'failed') => void,
): Promise<number> {
  const { knex, clock, ids, logger, releasedObjects } = deps;
  const record = (result: 'ok' | 'failed') => {
    try {
      onResult?.(result);
    } catch {
      // Metrics must never affect the purge.
    }
  };
  const cutoff = olderThan.toISOString();
  let deleted = 0;
  let after = '';
  for (;;) {
    const candidates: { id: string }[] = await knex('sessions')
      .where('updated_at', '<', cutoff)
      .where('id', '>', after)
      .orderBy('id', 'asc')
      .limit(CANDIDATE_BATCH)
      .select('id');
    for (const { id } of candidates) {
      after = id;
      let released: string[] | undefined;
      try {
        released = await deleteExpired(knex, id, cutoff, {
          clock,
          ids,
          keep,
        });
      } catch (error) {
        logger.error('Could not delete an expired session', {
          sessionId: id,
          error: error instanceof Error ? error.message : String(error),
        });
        record('failed');
        continue;
      }
      if (released) {
        deleted += 1;
        record('ok');
        await releasedObjects?.deleteReleased(released);
      }
    }
    if (candidates.length < CANDIDATE_BATCH) break;
  }
  return deleted;
}

/**
 * Deletes one session when it is still older than `cutoff` and has no active
 * run or active delegation.
 */
async function deleteExpired(
  knex: Knex,
  sessionId: string,
  cutoff: string,
  opts: {
    clock: Clock;
    ids: IdGenerator;
    keep?: (expired: ExpiredSession) => Promise<string>;
  },
): Promise<string[] | undefined> {
  for (let attempt = 0; attempt < DELETE_ATTEMPTS; attempt++) {
    try {
      return await knex.transaction(async trx => {
        const existing = await trx('sessions')
          .where({ id: sessionId })
          .first<{ id: string }>('id');
        if (!existing) return undefined;
        const held = await lockRunsSkipLockedForSession(trx, sessionId);
        if (!held) return undefined;
        const current = await runIdsForSession(trx, sessionId);
        if (!sameIds(held, current)) throw new DeleteRestart();
        const active = await trx('runs')
          .where({ active_session_id: sessionId })
          .first('id');
        if (active) return undefined;

        const sessionQuery = trx('sessions')
          .where({ id: sessionId })
          .andWhere('updated_at', '<', cutoff);
        const locked = await (isPostgres(trx)
          ? sessionQuery.forUpdate().skipLocked()
          : sessionQuery.forUpdate()
        ).first('id');
        if (!locked) return undefined;

        const after = await runIdsForSession(trx, sessionId);
        if (!sameIds(held, after)) throw new DeleteRestart();
        if (await hasActiveDelegation(trx, sessionId, cutoff)) {
          return undefined;
        }
        const now = opts.clock.now();
        if (opts.keep) {
          await keepExpired(trx, sessionId, now, {
            ...opts,
            keep: opts.keep,
          });
        }
        const keys = await releaseAttachmentObjects(trx, { sessionId }, now);
        const count = await trx('sessions').where({ id: sessionId }).delete();
        if (count === 0) throw new DeleteRestart();
        return keys;
      });
    } catch (error) {
      if (
        attempt < DELETE_ATTEMPTS - 1 &&
        (error instanceof DeleteRestart || isDeadlock(error))
      ) {
        continue;
      }
      if (error instanceof DeleteRestart || isDeadlock(error)) return undefined;
      throw error;
    }
  }
  return undefined;
}

/**
 * Reads the session in `trx`, gives it to `keep`, and lists it in
 * `expired_sessions` with the returned key.
 */
async function keepExpired(
  trx: Knex.Transaction,
  sessionId: string,
  now: Date,
  opts: {
    clock: Clock;
    ids: IdGenerator;
    keep: (expired: ExpiredSession) => Promise<string>;
  },
): Promise<void> {
  const row = await trx<SessionRow>('sessions')
    .where({ id: sessionId })
    .first();
  if (!row) throw new DeleteRestart();
  const session = toSession(row);
  const runRepo = new KnexRunRepository(trx, opts.clock, opts.ids);
  const itemLog = new KnexItemLog(trx, opts.clock);
  const expired: ExpiredSession = {
    session,
    runs: await runRepo.listBySession(sessionId),
    items: await itemLog.read(sessionId),
    queue: await new KnexQueuedMessageRepository(
      trx,
      opts.clock,
      opts.ids,
    ).list(sessionId),
    expiredAt: now.toISOString(),
  };
  const objectKey = await opts.keep(expired);
  await trx('expired_sessions').insert({
    session_id: session.id,
    owner_ref: session.ownerRef,
    agent_id: session.agentId,
    title: session.title ?? null,
    entity_ref: session.entityRef ?? null,
    created_at: session.createdAt,
    updated_at: session.updatedAt,
    expired_at: expired.expiredAt,
    object_key: objectKey,
  });
}

/**
 * Locks the runs of the given session in `id` order. Returns their ids, or
 * undefined when one of them is held by another transaction.
 */
async function lockRunsSkipLockedForSession(
  trx: Knex.Transaction,
  sessionId: string,
): Promise<string[] | undefined> {
  const ids = await runIdsForSession(trx, sessionId);
  const held: string[] = [];
  for (const id of ids) {
    const query = trx('runs').where({ id });
    const row = await (isPostgres(trx)
      ? query.forUpdate().skipLocked()
      : query.forUpdate()
    ).first('id');
    if (!row) return undefined;
    held.push(row.id);
  }
  return held;
}
