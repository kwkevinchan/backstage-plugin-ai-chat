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

import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { InputError } from '@backstage/errors';
import type {
  MemoryClock,
  MemoryStore,
  MemoryStoreCapabilities,
} from '../../application/ports';
import {
  assertOptionalMemoryKind,
  assertUserRef,
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_MERGE_SIMILARITY_THRESHOLD,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
  normalizeMemoryContent,
  type MemoryKind,
  type MemoryRecord,
  type MemorySearchOptions,
  type UpdateMemoryPatch,
  type UpsertMemoryInput,
  type UpsertMemoryResult,
} from '../../domain/memory';
import {
  validateOrganizationChanges,
  type ApplyOrganizationResult,
  type OrganizeChangeInput,
} from '../../domain/organization';
import {
  countUse,
  expiryOf,
  isExpired,
  kindOfNewMemory,
  pickEvictions,
  planNearDuplicateMerges,
  sourceAndKindWhenStoredAgain,
} from '../../domain/retention';
import { buildMemoryTsQuery } from '../../domain/searchTokens';
import {
  contentColumns,
  parseMergedIds,
  rowToRecord,
  TABLE,
  type MemoryRow,
} from './memoryRow';
import { applyOrganizationChanges } from './pgMemoryOrganization';

/**
 * Migration history table dedicated to the memory module so it never collides
 * with `ai-chat-backend` or `ai-chat-backend-module-knowledge`.
 *
 * @public
 */
export const MEMORY_MIGRATIONS_TABLE = 'knex_migrations_memory';

/**
 * Fails fast when initialized against SQLite, because `tsvector` full-text
 * search requires PostgreSQL.
 *
 * @public
 */
export function assertPostgresMemoryDatabase(db: Knex): void {
  const client = String(db.client?.config?.client ?? '').toLowerCase();
  if (client.includes('sqlite')) {
    throw new Error(
      `Memory module requires PostgreSQL (tsvector full-text search is not supported on SQLite client "${client}").`,
    );
  }
}

/**
 * Options for {@link PgMemoryStore}.
 *
 * @public
 */
export interface PgMemoryStoreOptions {
  db: Knex;
  maxMemoriesPerUser?: number;
  shortTermTtlDays?: number;
  promotionThreshold?: number;
  mergeSimilarityThreshold?: number;
  clock?: MemoryClock;
}

async function countMemories(db: Knex, user: string): Promise<number> {
  const res = await db(TABLE)
    .where({ user_ref: user })
    .count<{ count: string }[]>('* as count')
    .first();
  return Number(res?.count ?? 0);
}

/** The condition of `isExpired`, turned around, for a query. */
function notExpired(now: Date) {
  return (qb: Knex.QueryBuilder) => {
    qb.where('kind', 'long_term')
      .orWhereNull('expires_at')
      .orWhere('expires_at', '>', now);
  };
}

/**
 * PostgreSQL {@link MemoryStore} implementation with dedicated table, strict
 * per-user scoping, `tsvector` full-text search (ASCII + CJK bigrams), and
 * full lifecycle management.
 *
 * @public
 */
export class PgMemoryStore implements MemoryStore {
  readonly capabilities: MemoryStoreCapabilities = {
    managesLifecycle: false,
  };

  private readonly db: Knex;
  private readonly maxMemoriesPerUser: number;
  private readonly shortTermTtlDays: number;
  private readonly promotionThreshold: number;
  private readonly mergeSimilarityThreshold: number;
  private readonly clock: MemoryClock;

  constructor(options: PgMemoryStoreOptions) {
    assertPostgresMemoryDatabase(options.db);
    this.db = options.db;
    this.maxMemoriesPerUser =
      options.maxMemoriesPerUser ?? DEFAULT_MAX_MEMORIES_PER_USER;
    this.shortTermTtlDays =
      options.shortTermTtlDays ?? DEFAULT_SHORT_TERM_TTL_DAYS;
    this.promotionThreshold =
      options.promotionThreshold ?? DEFAULT_PROMOTION_THRESHOLD;
    this.mergeSimilarityThreshold =
      options.mergeSimilarityThreshold ?? DEFAULT_MERGE_SIMILARITY_THRESHOLD;
    this.clock = options.clock ?? { now: () => new Date() };
  }

  async upsert(
    userRef: string,
    input: UpsertMemoryInput,
  ): Promise<UpsertMemoryResult> {
    const user = assertUserRef(userRef);
    const content = normalizeMemoryContent(input.content);
    const requestedKind = assertOptionalMemoryKind(input.kind);

    const now = this.clock.now();
    await this.expire(user);

    const updatedExisting = await this.db.transaction(async trx => {
      let existingRow = input.id
        ? await trx<MemoryRow>(TABLE)
            .where({ user_ref: user, id: input.id })
            .forUpdate()
            .first()
        : undefined;

      if (!existingRow && !input.id) {
        existingRow = await trx<MemoryRow>(TABLE)
          .where('user_ref', user)
          .whereRaw('LOWER(TRIM(content)) = ?', [content.toLowerCase()])
          .orderBy('id', 'asc')
          .forUpdate()
          .first();
      }

      if (!existingRow) return undefined;

      const existingId = existingRow.id;
      const { source, kind } = sourceAndKindWhenStoredAgain(
        existingRow,
        input.source,
        requestedKind,
      );

      await trx(TABLE)
        .where({ user_ref: user, id: existingId })
        .update({
          ...contentColumns(trx, content),
          source,
          kind,
          last_used_at: now,
          expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
          source_session_id:
            input.sourceSessionId ?? existingRow.source_session_id,
          source_run_id: input.sourceRunId ?? existingRow.source_run_id,
        });

      const updated = await trx<MemoryRow>(TABLE)
        .where({ user_ref: user, id: existingId })
        .first();
      return rowToRecord(updated!);
    });

    if (updatedExisting) {
      return { status: 'stored', memory: updatedExisting };
    }

    const id = input.id ?? randomUUID();

    if ((await countMemories(this.db, user)) >= this.maxMemoriesPerUser) {
      await this.compactForSlot(user);
      if ((await countMemories(this.db, user)) >= this.maxMemoriesPerUser) {
        return {
          status: 'rejected_full',
          reason: `Personal memory limit (${this.maxMemoriesPerUser}) reached and all remaining memories are long-term. Delete unused memories to store new ones.`,
        };
      }
    }

    const kind = kindOfNewMemory(input.source, requestedKind);

    await this.db(TABLE).insert({
      id,
      user_ref: user,
      ...contentColumns(this.db, content),
      source: input.source,
      kind,
      created_at: now,
      last_used_at: now,
      expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
      use_count: 0,
      source_session_id: input.sourceSessionId ?? null,
      source_run_id: input.sourceRunId ?? null,
      merged_from_ids: '[]',
    });

    const inserted = await this.db<MemoryRow>(TABLE)
      .where({ user_ref: user, id })
      .first();
    return { status: 'stored', memory: rowToRecord(inserted!) };
  }

  async update(
    userRef: string,
    id: string,
    patch: UpdateMemoryPatch,
  ): Promise<MemoryRecord | undefined> {
    const user = assertUserRef(userRef);
    const trimmedId = typeof id === 'string' ? id.trim() : '';
    if (!trimmedId) return undefined;

    if (patch.content === undefined && patch.kind === undefined) {
      throw new InputError('Update requires at least one of content or kind');
    }
    const nextContentInput =
      patch.content !== undefined
        ? normalizeMemoryContent(patch.content)
        : undefined;
    const nextKindInput = assertOptionalMemoryKind(patch.kind);

    const now = this.clock.now();
    return this.db.transaction(async trx => {
      const existing = await trx<MemoryRow>(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .forUpdate()
        .first();
      if (!existing || isExpired(rowToRecord(existing), now)) return undefined;

      const content = nextContentInput ?? existing.content;
      const kind: MemoryKind = nextKindInput ?? existing.kind;

      await trx(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .update({
          ...contentColumns(trx, content),
          kind,
          last_used_at: now,
          expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
        });

      const updated = await trx<MemoryRow>(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .first();
      return updated ? rowToRecord(updated) : undefined;
    });
  }

  async list(userRef: string): Promise<MemoryRecord[]> {
    const user = assertUserRef(userRef);
    const now = this.clock.now();

    const rows = await this.db<MemoryRow>(TABLE)
      .where('user_ref', user)
      .andWhere(notExpired(now))
      .orderBy('last_used_at', 'desc')
      .orderBy('id', 'asc');

    return rows.map(rowToRecord);
  }

  async delete(userRef: string, id: string): Promise<boolean> {
    const user = assertUserRef(userRef);
    const directDeleted = await this.db(TABLE)
      .where({ user_ref: user, id })
      .delete();

    // Also remove any memory of the same user that absorbed `id` via compaction.
    const candidates = await this.db<MemoryRow>(TABLE)
      .where('user_ref', user)
      .whereNot('merged_from_ids', '[]')
      .select('id', 'merged_from_ids');

    let mergedDeleted = 0;
    for (const row of candidates) {
      if (parseMergedIds(row.merged_from_ids).includes(id)) {
        mergedDeleted += await this.db(TABLE)
          .where({ user_ref: user, id: row.id })
          .delete();
      }
    }

    return directDeleted > 0 || mergedDeleted > 0;
  }

  async search(
    userRef: string,
    query: string,
    options?: MemorySearchOptions,
  ): Promise<MemoryRecord[]> {
    const user = assertUserRef(userRef);
    const tsQuery = buildMemoryTsQuery(query);
    if (!tsQuery) return [];

    const now = this.clock.now();
    const limit = options?.limit ?? 10;

    const qb = this.db<MemoryRow>(TABLE)
      .select(
        '*',
        this.db.raw(
          "ts_rank_cd(search_tsv, to_tsquery('simple', ?))::double precision AS score",
          [tsQuery],
        ),
      )
      .where('user_ref', user)
      .whereRaw("search_tsv @@ to_tsquery('simple', ?)", [tsQuery])
      .andWhere(notExpired(now));

    if (options?.kind) {
      qb.andWhere('kind', options.kind);
    }

    const rows = await qb
      .orderBy('score', 'desc')
      .orderBy('id', 'asc')
      .limit(limit);

    return rows.map(rowToRecord);
  }

  async recordUsage(userRef: string, ids: readonly string[]): Promise<void> {
    const user = assertUserRef(userRef);
    const uniqueIds = Array.from(new Set(ids)).sort((a, b) =>
      a.localeCompare(b),
    );
    if (uniqueIds.length === 0) return;

    const now = this.clock.now();
    await this.db.transaction(async trx => {
      const rows = await trx<MemoryRow>(TABLE)
        .where('user_ref', user)
        .whereIn('id', uniqueIds)
        .orderBy('id', 'asc')
        .forUpdate();

      for (const record of rows.map(rowToRecord)) {
        if (isExpired(record, now)) continue;
        const used = countUse(
          record,
          now,
          this.promotionThreshold,
          this.shortTermTtlDays,
        );
        await trx(TABLE)
          .where({ user_ref: user, id: record.id })
          .update({
            use_count: used.useCount,
            last_used_at: used.lastUsedAt,
            kind: used.kind,
            expires_at: used.expiresAt ?? null,
          });
      }
    });
  }

  async expire(userRef: string): Promise<number> {
    const user = assertUserRef(userRef);
    const now = this.clock.now();
    return this.db(TABLE)
      .where({ user_ref: user, kind: 'short_term' })
      .whereNotNull('expires_at')
      .andWhere('expires_at', '<=', now)
      .delete();
  }

  async expireAll(): Promise<number> {
    const now = this.clock.now();
    return this.db(TABLE)
      .where({ kind: 'short_term' })
      .whereNotNull('expires_at')
      .andWhere('expires_at', '<=', now)
      .delete();
  }

  private async compactInTrx(
    trx: Knex.Transaction,
    user: string,
    targetMax: number = this.maxMemoriesPerUser,
  ): Promise<{ evicted: number; merged: number }> {
    // Lock candidate short-term rows once in deterministic `id` order to
    // prevent deadlocks.
    const lockedShortTermRows = await trx<MemoryRow>(TABLE)
      .where({ user_ref: user, kind: 'short_term' })
      .orderBy('id', 'asc')
      .forUpdate();

    const { merges, remaining } = planNearDuplicateMerges(
      lockedShortTermRows.map(rowToRecord),
      this.mergeSimilarityThreshold,
    );
    let merged = 0;
    for (const { keeperId, absorbedIds, mergedFromIds, useCount } of merges) {
      for (const id of absorbedIds) {
        await trx(TABLE).where({ user_ref: user, id }).delete();
      }
      await trx(TABLE)
        .where({ user_ref: user, id: keeperId })
        .update({
          merged_from_ids: JSON.stringify(mergedFromIds),
          use_count: useCount,
        });
      merged += absorbedIds.length;
    }

    const evictions = pickEvictions(
      remaining,
      (await countMemories(trx, user)) - targetMax,
    );
    for (const { id } of evictions) {
      await trx(TABLE).where({ user_ref: user, id }).delete();
    }

    return { evicted: evictions.length, merged };
  }

  async compact(userRef: string): Promise<{ evicted: number; merged: number }> {
    const user = assertUserRef(userRef);
    await this.expire(user);

    return this.db.transaction(trx =>
      this.compactInTrx(trx, user, this.maxMemoriesPerUser),
    );
  }

  async applyOrganization(
    userRef: string,
    rawChanges: readonly OrganizeChangeInput[],
  ): Promise<ApplyOrganizationResult> {
    const user = assertUserRef(userRef);
    const changes = validateOrganizationChanges(rawChanges);
    if (changes.length === 0) {
      return { status: 'applied' };
    }

    const now = this.clock.now();
    return this.db.transaction(trx =>
      applyOrganizationChanges(trx, user, changes, now),
    );
  }

  private async compactForSlot(userRef: string): Promise<void> {
    await this.db.transaction(async trx => {
      await this.compactInTrx(trx, userRef, this.maxMemoriesPerUser - 1);
    });
  }
}
