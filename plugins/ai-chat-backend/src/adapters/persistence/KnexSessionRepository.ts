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
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import { markAttachmentsUsed } from './attachmentRows';
import { deleteSession } from './deleteSession';
import { reserveSeq, writeItems } from './itemRows';
import { purgeExpiredSessions } from './purgeExpiredSessions';
import type { ReleasedObjects } from './sessionDeleteSupport';
import { selectInBatches } from './batches';
import { toSession, type SessionRow } from './sessionRows';
import {
  type ExpiredSession,
  type Logger,
  type SessionListCursor,
  type SessionRepository,
} from '../../application/ports';
import {
  SessionNotFound,
  normalizeSearchQuery,
  searchLikePattern,
  type NewSession,
  type Session,
  type SessionPatch,
} from '../../domain';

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
    private readonly releasedObjects?: ReleasedObjects,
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
      pinned: false,
      auto_approve_tasks: false,
      archived_at: null,
      ...(input.origin !== undefined && { origin: input.origin }),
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

  async listByIds(
    ownerRef: string,
    ids: readonly string[],
  ): Promise<Session[]> {
    const rows = await selectInBatches(ids, batch =>
      this.knex<SessionRow>('sessions')
        .where({ owner_ref: ownerRef })
        .whereIn('id', batch),
    );
    return rows.map(toSession);
  }

  async listByOwner(
    ownerRef: string,
    opts: {
      includeArchived?: boolean;
      limit?: number;
      after?: SessionListCursor;
      query?: string;
      entityRef?: string;
      agentId?: string;
      order?: 'pinned' | 'updated';
    } = {},
  ): Promise<Session[]> {
    const query = this.knex<SessionRow>('sessions').where({
      owner_ref: ownerRef,
    });
    if (!opts.includeArchived) query.whereNull('archived_at');
    if (opts.agentId !== undefined) {
      query.where({ agent_id: opts.agentId });
    }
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
      ...(opts.order === 'updated'
        ? []
        : [{ column: 'pinned', order: 'desc' as const }]),
      { column: 'updated_at', order: 'desc' },
      { column: 'id', order: 'asc' },
    ]);
    if (opts.limit !== undefined) query.limit(opts.limit);
    return (await query).map(toSession);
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
    if (patch.language !== undefined) changes.language = patch.language;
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

  /** See `deleteSession` for the order of the locks. */
  delete(sessionId: string): Promise<void> {
    return deleteSession(
      {
        knex: this.knex,
        clock: this.clock,
        releasedObjects: this.releasedObjects,
      },
      sessionId,
    );
  }

  /** See `purgeExpiredSessions` for the order of the locks. */
  purgeExpired(
    olderThan: Date,
    keep?: (expired: ExpiredSession) => Promise<string>,
    onResult?: (result: 'ok' | 'failed') => void,
  ): Promise<number> {
    return purgeExpiredSessions(
      {
        knex: this.knex,
        clock: this.clock,
        ids: this.ids,
        logger: this.logger,
        releasedObjects: this.releasedObjects,
      },
      olderThan,
      keep,
      onResult,
    );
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
