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

import {
  dedupeKeyOf,
  type Clock,
  type IdGenerator,
  type Item,
  type ItemDraft,
  type ReasoningEffort,
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import { KnexItemLog } from './KnexItemLog';
import { KnexQueuedMessageRepository } from './KnexQueuedMessageRepository';
import { KnexRunRepository } from './KnexRunRepository';
import { isPostgres } from './postgres';
import {
  markAttachmentsUsed,
  releaseAttachmentObjects,
  reserveSeq,
  writeItems,
} from './transactions';
import {
  ACTIVE_DELEGATION_STATUSES,
  type ExpiredSession,
  type Logger,
  type SessionListCursor,
  type SessionRepository,
} from '../../application/ports';
import {
  DelegationAlreadyActive,
  RunAlreadyActive,
  SessionNotFound,
  normalizeSearchQuery,
  searchLikePattern,
  type NewSession,
  type Session,
  type SessionPatch,
} from '../../domain';

type SessionRow = {
  id: string;
  owner_ref: string;
  agent_id: string;
  model_id: string | null;
  reasoning_effort: ReasoningEffort | null;
  title: string | null;
  entity_ref: string | null;
  enabled_toolsets: string;
  forked_from_session: string | null;
  forked_from_seq: number | null;
  forked_copied_up_to_seq: number | null;
  parent_session_id: string | null;
  delegation_id: string | null;
  pinned: boolean | number;
  auto_approve_tasks: boolean | number;
  auto_approve_delegation?: boolean | number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** How many sessions past the retention one query of `purgeExpired` reads. */
const CANDIDATE_BATCH = 500;

/** How often a delete starts over when a run is inserted while it locks. */
const DELETE_ATTEMPTS = 8;

/** Rolls the delete back so it can lock the new run before the session. */
class DeleteRestart extends Error {
  constructor() {
    super('A run was inserted while the session was being deleted');
    this.name = 'DeleteRestart';
  }
}

/**
 * The sessions in the `sessions` table. A delete takes the images of the
 * session with it (foreign key); the keys of their objects go to
 * `attachment_object_deletions` in the same transaction, and
 * `releasedObjects` deletes the objects after it commits.
 */
export class KnexSessionRepository implements SessionRepository {
  constructor(
    private readonly knex: Knex,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly logger: Logger,
    private readonly releasedObjects?: {
      deleteReleased(keys: string[]): Promise<void>;
    },
  ) {}

  async create(input: NewSession): Promise<Session> {
    const now = this.clock.now().toISOString();
    const row: SessionRow = {
      id: input.id ?? this.ids.next(),
      owner_ref: input.ownerRef,
      agent_id: input.agentId,
      model_id: input.modelId ?? null,
      reasoning_effort: input.reasoningEffort ?? null,
      title: input.title ?? null,
      entity_ref: input.entityRef ?? null,
      enabled_toolsets: JSON.stringify(input.enabledToolsets ?? []),
      forked_from_session: input.forkedFrom?.sessionId ?? null,
      forked_from_seq: input.forkedFrom?.seq ?? null,
      forked_copied_up_to_seq: input.forkedCopiedUpToSeq ?? null,
      parent_session_id: input.parentSessionId ?? null,
      delegation_id: input.delegationId ?? null,
      pinned: false,
      auto_approve_tasks: false,
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    await this.knex('sessions').insert(row);
    return toSession(row);
  }

  async get(sessionId: string): Promise<Session> {
    const row = await this.knex<SessionRow>('sessions')
      .where({ id: sessionId })
      .first();
    if (!row) throw new SessionNotFound(sessionId);
    return toSession(row);
  }

  async listByOwner(
    ownerRef: string,
    opts: {
      includeArchived?: boolean;
      limit?: number;
      after?: SessionListCursor;
      query?: string;
      entityRef?: string;
    } = {},
  ): Promise<Session[]> {
    const query = this.knex<SessionRow>('sessions')
      .where({ owner_ref: ownerRef })
      .whereNull('parent_session_id');
    if (!opts.includeArchived) query.whereNull('archived_at');
    if (opts.entityRef !== undefined) {
      query.where({ entity_ref: opts.entityRef });
    }
    // JS only trims the query. Both sides of LIKE use SQL lower(), so
    // SQLite and PostgreSQL apply the same function. `%` and `_` in the
    // query are ordinary characters.
    if (normalizeSearchQuery(opts.query).length > 0) {
      query.whereRaw("lower(title) like lower(?) escape '!'", [
        searchLikePattern(opts.query ?? ''),
      ]);
    }
    if (opts.after) {
      // Keyset: the rows after the cursor in the order below. Pinned rows
      // come first, so after a pinned row come the rest of the pinned ones
      // and then every row that is not pinned.
      const { pinned, updatedAt, id } = opts.after;
      query.where(outer => {
        outer.where(inner =>
          inner
            .where('pinned', pinned)
            .andWhere(rest =>
              rest
                .where('updated_at', '<', updatedAt)
                .orWhere(tie =>
                  tie.where('updated_at', updatedAt).andWhere('id', '>', id),
                ),
            ),
        );
        if (pinned) outer.orWhere('pinned', false);
      });
    }
    query.orderBy([
      { column: 'pinned', order: 'desc' },
      { column: 'updated_at', order: 'desc' },
      { column: 'id', order: 'asc' },
    ]);
    if (opts.limit !== undefined) query.limit(opts.limit);
    return (await query).map(toSession);
  }

  async listChildSessions(parentSessionId: string): Promise<Session[]> {
    const rows = await this.knex<SessionRow>('sessions')
      .where({ parent_session_id: parentSessionId })
      .orderBy([
        { column: 'created_at', order: 'asc' },
        { column: 'id', order: 'asc' },
      ]);
    return rows.map(toSession);
  }

  async update(sessionId: string, patch: SessionPatch): Promise<Session> {
    const now = this.clock.now().toISOString();
    const changes: Record<string, unknown> = { updated_at: now };
    if (patch.title !== undefined) changes.title = patch.title;
    if (patch.pinned !== undefined) changes.pinned = patch.pinned;
    if (patch.autoApproveTasks !== undefined) {
      changes.auto_approve_tasks = patch.autoApproveTasks;
    }
    if (patch.autoApproveDelegation !== undefined) {
      changes.auto_approve_delegation = patch.autoApproveDelegation;
    }
    if (patch.archived !== undefined) {
      changes.archived_at = patch.archived ? now : null;
    }
    if (patch.enabledToolsets !== undefined) {
      changes.enabled_toolsets = JSON.stringify(patch.enabledToolsets);
    }
    if (patch.modelId !== undefined) changes.model_id = patch.modelId;
    if (patch.reasoningEffort !== undefined) {
      changes.reasoning_effort = patch.reasoningEffort;
    }
    const count = await this.knex('sessions')
      .where({ id: sessionId })
      .update(changes);
    if (count === 0) throw new SessionNotFound(sessionId);
    return this.get(sessionId);
  }

  async bindEntityIfUnbound(
    sessionId: string,
    entityRef: string,
  ): Promise<boolean> {
    const now = this.clock.now().toISOString();
    const count = await this.knex('sessions')
      .where({ id: sessionId })
      .whereNull('entity_ref')
      .update({ entity_ref: entityRef, updated_at: now });
    return count > 0;
  }

  async setTitleIfAbsent(sessionId: string, title: string): Promise<boolean> {
    const now = this.clock.now().toISOString();
    const count = await this.knex('sessions')
      .where({ id: sessionId })
      .whereNull('title')
      .update({ title, updated_at: now });
    return count > 0;
  }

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
  async delete(sessionId: string): Promise<void> {
    for (let attempt = 0; attempt < DELETE_ATTEMPTS; attempt++) {
      try {
        const released = await this.knex.transaction(async trx => {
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
          const releaseTime = this.clock.now();
          for (const id of tree.bottomUpIds) {
            keys.push(
              ...(await releaseAttachmentObjects(
                trx,
                { sessionId: id },
                releaseTime,
              )),
            );
          }
          // Delete bottom-up because `parent_session_id` uses `ON DELETE RESTRICT`.
          for (const id of tree.bottomUpIds) {
            const count = await trx('sessions').where({ id }).delete();
            if (count === 0 && id === sessionId) {
              throw new SessionNotFound(sessionId);
            }
          }
          return keys;
        });
        await this.releasedObjects?.deleteReleased(released);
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

  /**
   * Deletes root sessions last changed strictly before `olderThan` along with
   * their descendant sub-sessions, except any tree whose session has an active
   * run or active delegation (SE-05). Each root session tree is its own
   * transaction, locking runs first (`id` order), then sessions (`id` order).
   * On PostgreSQL a row another transaction holds is skipped (`SKIP LOCKED`),
   * so two purges do not delete one session twice and do not wait on each
   * other. A session tree whose delete fails is logged and left for the next
   * purge; the others are still deleted.
   *
   * With `keep`, the root session and its descendant sub-sessions are read in
   * that transaction, after their rows are locked, and given to `keep`; the
   * root row in `expired_sessions` is written there too.
   */
  async purgeExpired(
    olderThan: Date,
    keep?: (expired: ExpiredSession) => Promise<string>,
    onResult?: (result: 'ok' | 'failed') => void,
  ): Promise<number> {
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
      const candidates: { id: string }[] = await this.knex('sessions')
        .whereNull('parent_session_id')
        .where('updated_at', '<', cutoff)
        .where('id', '>', after)
        .orderBy('id', 'asc')
        .limit(CANDIDATE_BATCH)
        .select('id');
      for (const { id } of candidates) {
        after = id;
        let released: string[] | undefined;
        try {
          released = await deleteExpired(this.knex, id, cutoff, {
            clock: this.clock,
            ids: this.ids,
            keep,
          });
        } catch (error) {
          this.logger.error('Could not delete an expired session', {
            sessionId: id,
            error: error instanceof Error ? error.message : String(error),
          });
          record('failed');
          continue;
        }
        if (released) {
          deleted += 1;
          record('ok');
          await this.releasedObjects?.deleteReleased(released);
        }
      }
      if (candidates.length < CANDIDATE_BATCH) break;
    }
    return deleted;
  }

  async seedItems(sessionId: string, drafts: ItemDraft[]): Promise<Item[]> {
    if (drafts.length === 0) return [];
    const keys = drafts.map(draft => dedupeKeyOf(draft));
    return this.knex.transaction(async trx => {
      const firstSeq = await reserveSeq(trx, sessionId, drafts.length);
      const written = await writeItems(trx, this.clock, {
        sessionId,
        firstSeq,
        drafts,
        keys,
      });
      for (const item of written) {
        if (item.kind === 'user_message' && item.attachments?.length) {
          await markAttachmentsUsed(
            trx,
            sessionId,
            item.attachments.map(ref => ref.id),
            item.seq,
          );
        }
      }
      return written;
    });
  }
}

type SessionTree = {
  /** Sorted session ids (root + all descendants) for deterministic locking. */
  allIds: string[];
  /** Post-order traversal (deepest children first, root last) for deletion. */
  bottomUpIds: string[];
  /** Descendant session ids only (excluding the root). */
  descendantIds: string[];
};

async function collectSessionTree(
  trx: Knex.Transaction,
  rootSessionId: string,
): Promise<SessionTree | undefined> {
  const root = await trx('sessions')
    .where({ id: rootSessionId })
    .first<{ id: string }>('id');
  if (!root) return undefined;

  const bottomUpIds: string[] = [];
  const descendantIds: string[] = [];
  const visited = new Set<string>();

  const walk = async (sessionId: string, isRoot: boolean): Promise<void> => {
    if (visited.has(sessionId)) return;
    visited.add(sessionId);
    const children: { id: string }[] = await trx('sessions')
      .where({ parent_session_id: sessionId })
      .orderBy('id', 'asc')
      .select('id');
    for (const child of children) {
      await walk(child.id, false);
    }
    if (!isRoot) descendantIds.push(sessionId);
    bottomUpIds.push(sessionId);
  };

  await walk(rootSessionId, true);
  return {
    allIds: [...bottomUpIds].sort(),
    bottomUpIds,
    descendantIds,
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

async function runIdsForSessions(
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

function sameIds(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

function isDeadlock(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '40P01'
  );
}

/**
 * Deletes one root session tree when it is still older than `cutoff` and has
 * no active run or active delegation across the parent and its descendants.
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
        const tree = await collectSessionTree(trx, sessionId);
        if (!tree) return undefined;
        const held = await lockRunsSkipLockedForSessions(trx, tree.allIds);
        if (!held) return undefined;
        const current = await runIdsForSessions(trx, tree.allIds);
        if (!sameIds(held, current)) throw new DeleteRestart();
        const active = await trx('runs')
          .whereIn('active_session_id', tree.allIds)
          .first('id');
        if (active) return undefined;

        for (const id of tree.allIds) {
          const sessionQuery = trx('sessions').where({ id });
          if (id === sessionId) {
            sessionQuery
              .whereNull('parent_session_id')
              .andWhere('updated_at', '<', cutoff);
          }
          const locked = await (isPostgres(trx)
            ? sessionQuery.forUpdate().skipLocked()
            : sessionQuery.forUpdate()
          ).first('id');
          if (!locked) return undefined;
        }
        const afterTree = await collectSessionTree(trx, sessionId);
        if (!afterTree || !sameIds(tree.allIds, afterTree.allIds)) {
          throw new DeleteRestart();
        }
        const after = await runIdsForSessions(trx, tree.allIds);
        if (!sameIds(held, after)) throw new DeleteRestart();
        if (await hasActiveDelegation(trx, tree.allIds)) {
          return undefined;
        }
        const now = opts.clock.now();
        if (opts.keep) {
          await keepExpired(trx, sessionId, tree.descendantIds, now, {
            ...opts,
            keep: opts.keep,
          });
        }
        const keys: string[] = [];
        for (const id of tree.bottomUpIds) {
          keys.push(
            ...(await releaseAttachmentObjects(trx, { sessionId: id }, now)),
          );
        }
        for (const id of tree.bottomUpIds) {
          const count = await trx('sessions').where({ id }).delete();
          if (count === 0 && id === sessionId) throw new DeleteRestart();
        }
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

async function hasActiveDelegation(
  trx: Knex.Transaction,
  sessionIds: readonly string[],
): Promise<boolean> {
  if (sessionIds.length === 0) return false;
  const activeChain = await trx('delegation_chains')
    .whereIn('root_session_id', [...sessionIds])
    .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
    .first('id');
  if (activeChain) return true;

  const activeGrant = await trx('delegations')
    .where(qb => {
      qb.whereIn('root_session_id', [...sessionIds]).orWhereIn(
        'child_session_id',
        [...sessionIds],
      );
    })
    .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
    .first('id');
  return Boolean(activeGrant);
}

/**
 * Reads the root session and any descendant sub-sessions in `trx`, gives them
 * to `keep`, and lists the root in `expired_sessions` with the returned key.
 */
async function keepExpired(
  trx: Knex.Transaction,
  sessionId: string,
  descendantIds: readonly string[],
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
  const childSessions: NonNullable<ExpiredSession['childSessions']> = [];
  for (const childId of descendantIds) {
    const childRow = await trx<SessionRow>('sessions')
      .where({ id: childId })
      .first();
    if (!childRow) continue;
    childSessions.push({
      session: toSession(childRow),
      runs: await runRepo.listBySession(childId),
      items: await itemLog.read(childId),
    });
  }
  const expired: ExpiredSession = {
    session,
    runs: await runRepo.listBySession(sessionId),
    items: await itemLog.read(sessionId),
    queue: await new KnexQueuedMessageRepository(
      trx,
      opts.clock,
      opts.ids,
    ).list(sessionId),
    ...(childSessions.length > 0 && { childSessions }),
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
 * Locks the runs of the given sessions in `id` order. Returns their ids, or
 * undefined when one of them is held by another transaction.
 */
async function lockRunsSkipLockedForSessions(
  trx: Knex.Transaction,
  sessionIds: readonly string[],
): Promise<string[] | undefined> {
  const ids = await runIdsForSessions(trx, sessionIds);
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

function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    ownerRef: row.owner_ref,
    agentId: row.agent_id,
    ...(row.model_id !== null && { modelId: row.model_id }),
    ...(row.reasoning_effort !== null && {
      reasoningEffort: row.reasoning_effort,
    }),
    ...(row.title !== null && { title: row.title }),
    ...(row.entity_ref !== null && { entityRef: row.entity_ref }),
    enabledToolsets: JSON.parse(row.enabled_toolsets),
    ...(row.forked_from_session !== null &&
      row.forked_from_seq !== null && {
        forkedFrom: {
          sessionId: row.forked_from_session,
          seq: row.forked_from_seq,
        },
      }),
    ...(row.forked_copied_up_to_seq !== null &&
      row.forked_copied_up_to_seq !== undefined && {
        forkedCopiedUpToSeq: Number(row.forked_copied_up_to_seq),
      }),
    ...(row.parent_session_id !== null &&
      row.parent_session_id !== undefined && {
        parentSessionId: row.parent_session_id,
      }),
    ...(row.delegation_id !== null &&
      row.delegation_id !== undefined && {
        delegationId: row.delegation_id,
      }),
    pinned: Boolean(row.pinned),
    autoApproveTasks: Boolean(row.auto_approve_tasks),
    ...(Boolean(row.auto_approve_delegation) && {
      autoApproveDelegation: true,
    }),
    ...(row.archived_at !== null && { archivedAt: row.archived_at }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
