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
import { InputError } from '@backstage/errors';
import type { Knex } from 'knex';
import {
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_MERGE_SIMILARITY_THRESHOLD,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
  addDays,
  assertOptionalMemoryKind,
  assertUserRef,
  buildMemorySearchTokens,
  buildMemoryTsQuery,
  computeMemoryRevision,
  computeMergedMemoryFields,
  jaccardSimilarity,
  normalizeMemoryContent,
  validateOrganizationChanges,
  type ApplyOrganizationResult,
  type MemoryClock,
  type MemoryKind,
  type MemoryRecord,
  type MemorySearchOptions,
  type MemorySource,
  type MemoryStore,
  type MemoryStoreCapabilities,
  type OrganizeChangeInput,
  type UpdateMemoryPatch,
  type UpsertMemoryInput,
  type UpsertMemoryResult,
} from './MemoryStore';

const TABLE = 'ai_chat_user_memories';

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

interface MemoryRow {
  id: string;
  user_ref: string;
  content: string;
  source: MemorySource;
  kind: MemoryKind;
  created_at: Date | string;
  last_used_at: Date | string;
  expires_at: Date | string | null;
  use_count: number;
  source_session_id: string | null;
  source_run_id: string | null;
  merged_from_ids: string;
}

function parseMergedIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}

function rowToRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    userRef: row.user_ref,
    content: row.content,
    source: row.source,
    kind: row.kind,
    createdAt: new Date(row.created_at),
    lastUsedAt: new Date(row.last_used_at),
    ...(row.expires_at ? { expiresAt: new Date(row.expires_at) } : {}),
    useCount: Number(row.use_count ?? 0),
    ...(row.source_session_id
      ? { sourceSessionId: row.source_session_id }
      : {}),
    ...(row.source_run_id ? { sourceRunId: row.source_run_id } : {}),
    mergedFromIds: parseMergedIds(row.merged_from_ids),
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

    const searchTokens = buildMemorySearchTokens(content);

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
      const kind: MemoryKind =
        requestedKind ??
        (input.source === 'stated' || existingRow.kind === 'long_term'
          ? 'long_term'
          : 'short_term');
      const source: MemorySource =
        input.source === 'stated' || existingRow.source === 'stated'
          ? 'stated'
          : 'inferred';
      const expiresAt =
        kind === 'long_term' ? null : addDays(now, this.shortTermTtlDays);

      await trx(TABLE)
        .where({ user_ref: user, id: existingId })
        .update({
          content,
          source,
          kind,
          last_used_at: now,
          expires_at: expiresAt,
          source_session_id:
            input.sourceSessionId ?? existingRow.source_session_id,
          source_run_id: input.sourceRunId ?? existingRow.source_run_id,
          search_tokens: searchTokens,
          search_tsv: trx.raw("to_tsvector('simple', ?)", [searchTokens]),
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

    const countRes = await this.db(TABLE)
      .where({ user_ref: user })
      .count<{ count: string }[]>('* as count')
      .first();
    let currentCount = Number(countRes?.count ?? 0);

    if (currentCount >= this.maxMemoriesPerUser) {
      await this.compactForSlot(user);
      const afterRes = await this.db(TABLE)
        .where({ user_ref: user })
        .count<{ count: string }[]>('* as count')
        .first();
      currentCount = Number(afterRes?.count ?? 0);
      if (currentCount >= this.maxMemoriesPerUser) {
        return {
          status: 'rejected_full',
          reason: `Personal memory limit (${this.maxMemoriesPerUser}) reached and all remaining memories are long-term. Delete unused memories to store new ones.`,
        };
      }
    }

    const kind: MemoryKind =
      requestedKind ?? (input.source === 'stated' ? 'long_term' : 'short_term');
    const expiresAt =
      kind === 'long_term' ? null : addDays(now, this.shortTermTtlDays);

    await this.db(TABLE).insert({
      id,
      user_ref: user,
      content,
      source: input.source,
      kind,
      created_at: now,
      last_used_at: now,
      expires_at: expiresAt,
      use_count: 0,
      source_session_id: input.sourceSessionId ?? null,
      source_run_id: input.sourceRunId ?? null,
      merged_from_ids: '[]',
      search_tokens: searchTokens,
      search_tsv: this.db.raw("to_tsvector('simple', ?)", [searchTokens]),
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
      if (!existing) return undefined;
      if (
        existing.kind === 'short_term' &&
        existing.expires_at &&
        new Date(existing.expires_at).getTime() <= now.getTime()
      ) {
        return undefined;
      }

      const content = nextContentInput ?? existing.content;
      const kind: MemoryKind = nextKindInput ?? existing.kind;
      const expiresAt =
        kind === 'long_term' ? null : addDays(now, this.shortTermTtlDays);
      const searchTokens = buildMemorySearchTokens(content);

      await trx(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .update({
          content,
          kind,
          last_used_at: now,
          expires_at: expiresAt,
          search_tokens: searchTokens,
          search_tsv: trx.raw("to_tsvector('simple', ?)", [searchTokens]),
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
      .andWhere(qb => {
        qb.where('kind', 'long_term')
          .orWhereNull('expires_at')
          .orWhere('expires_at', '>', now);
      })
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
      .andWhere(sub => {
        sub
          .where('kind', 'long_term')
          .orWhereNull('expires_at')
          .orWhere('expires_at', '>', now);
      });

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

      for (const row of rows) {
        if (
          row.kind === 'short_term' &&
          row.expires_at &&
          new Date(row.expires_at).getTime() <= now.getTime()
        ) {
          continue;
        }
        const nextCount = Number(row.use_count ?? 0) + 1;
        const promoted =
          row.kind === 'short_term' && nextCount >= this.promotionThreshold;
        const nextKind: MemoryKind = promoted ? 'long_term' : row.kind;
        const nextExpiresAt =
          nextKind === 'long_term' ? null : addDays(now, this.shortTermTtlDays);

        await trx(TABLE).where({ user_ref: user, id: row.id }).update({
          use_count: nextCount,
          last_used_at: now,
          kind: nextKind,
          expires_at: nextExpiresAt,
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
  ): Promise<{ evicted: number; merged: number }> {
    let evicted = 0;
    let merged = 0;

    // Lock candidate short-term rows in deterministic `id` order to prevent
    // deadlocks, then sort in memory into the existing processing order.
    const lockedShortTermRows = await trx<MemoryRow>(TABLE)
      .where({ user_ref: user, kind: 'short_term' })
      .orderBy('id', 'asc')
      .forUpdate();

    const shortTermRows = [...lockedShortTermRows].sort(
      (a, b) =>
        new Date(b.last_used_at).getTime() -
          new Date(a.last_used_at).getTime() || a.id.localeCompare(b.id),
    );

    const removed = new Set<string>();
    for (let i = 0; i < shortTermRows.length; i++) {
      const keeper = shortTermRows[i];
      if (removed.has(keeper.id)) continue;
      let keeperMerged = parseMergedIds(keeper.merged_from_ids);
      let keeperUseCount = Number(keeper.use_count ?? 0);
      let dirty = false;

      for (let j = i + 1; j < shortTermRows.length; j++) {
        const dup = shortTermRows[j];
        if (removed.has(dup.id)) continue;
        if (
          jaccardSimilarity(keeper.content, dup.content) >=
          this.mergeSimilarityThreshold
        ) {
          keeperMerged = Array.from(
            new Set([
              ...keeperMerged,
              dup.id,
              ...parseMergedIds(dup.merged_from_ids),
            ]),
          );
          keeperUseCount = Math.max(keeperUseCount, Number(dup.use_count ?? 0));
          await trx(TABLE).where({ user_ref: user, id: dup.id }).delete();
          removed.add(dup.id);
          merged += 1;
          dirty = true;
        }
      }

      if (dirty) {
        await trx(TABLE)
          .where({ user_ref: user, id: keeper.id })
          .update({
            merged_from_ids: JSON.stringify(keeperMerged),
            use_count: keeperUseCount,
          });
      }
    }

    const countRes = await trx(TABLE)
      .where({ user_ref: user })
      .count<{ count: string }[]>('* as count')
      .first();
    let total = Number(countRes?.count ?? 0);

    if (total > this.maxMemoriesPerUser) {
      const lruRows = shortTermRows
        .filter(row => !removed.has(row.id))
        .sort(
          (a, b) =>
            new Date(a.last_used_at).getTime() -
              new Date(b.last_used_at).getTime() || a.id.localeCompare(b.id),
        );
      for (const candidate of lruRows) {
        if (total <= this.maxMemoriesPerUser) break;
        await trx(TABLE).where({ user_ref: user, id: candidate.id }).delete();
        removed.add(candidate.id);
        total -= 1;
        evicted += 1;
      }
    }

    return { evicted, merged };
  }

  async compact(userRef: string): Promise<{ evicted: number; merged: number }> {
    const user = assertUserRef(userRef);
    await this.expire(user);

    return this.db.transaction(trx => this.compactInTrx(trx, user));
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

    const allIds = Array.from(
      new Set(changes.flatMap(c => c.sources.map(s => s.id))),
    ).sort((a, b) => a.localeCompare(b));
    const now = this.clock.now();

    return this.db.transaction(async trx => {
      const lockedRows = await trx<MemoryRow>(TABLE)
        .where('user_ref', user)
        .whereIn('id', allIds)
        .orderBy('id', 'asc')
        .forUpdate();

      const byId = new Map<string, MemoryRecord>();
      for (const row of lockedRows) {
        byId.set(row.id, rowToRecord(row));
      }

      const conflictIndices: number[] = [];
      for (let i = 0; i < changes.length; i++) {
        const change = changes[i];
        let hasConflict = false;
        for (const src of change.sources) {
          const rec = byId.get(src.id);
          const isExpired =
            rec !== undefined &&
            rec.kind === 'short_term' &&
            rec.expiresAt !== undefined &&
            rec.expiresAt.getTime() <= now.getTime();
          if (
            !rec ||
            isExpired ||
            computeMemoryRevision(rec.content) !== src.revision
          ) {
            hasConflict = true;
            break;
          }
        }
        if (hasConflict) {
          conflictIndices.push(i);
        }
      }

      if (conflictIndices.length > 0) {
        return { status: 'conflict', conflictIndices };
      }

      for (const change of changes) {
        if (change.type === 'merge') {
          const sourceRecords = change.sources.map(src => byId.get(src.id)!);
          const { keeperId, absorbedIds, merged } = computeMergedMemoryFields(
            sourceRecords,
            change.content,
          );
          const searchTokens = buildMemorySearchTokens(merged.content);

          // Delete absorbed rows directly inside the transaction instead of
          // calling delete(), which cascades through merged_from_ids.
          if (absorbedIds.length > 0) {
            await trx(TABLE)
              .where('user_ref', user)
              .whereIn('id', absorbedIds)
              .delete();
          }

          await trx(TABLE)
            .where({ user_ref: user, id: keeperId })
            .update({
              content: merged.content,
              source: merged.source,
              kind: merged.kind,
              last_used_at: merged.lastUsedAt,
              expires_at: merged.expiresAt ?? null,
              use_count: merged.useCount,
              merged_from_ids: JSON.stringify(merged.mergedFromIds),
              search_tokens: searchTokens,
              search_tsv: trx.raw("to_tsvector('simple', ?)", [searchTokens]),
            });
        } else if (change.type === 'rewrite') {
          const targetId = change.sources[0].id;
          const searchTokens = buildMemorySearchTokens(change.content);
          await trx(TABLE)
            .where({ user_ref: user, id: targetId })
            .update({
              content: change.content,
              search_tokens: searchTokens,
              search_tsv: trx.raw("to_tsvector('simple', ?)", [searchTokens]),
            });
        } else {
          const targetId = change.sources[0].id;
          await trx(TABLE).where({ user_ref: user, id: targetId }).delete();
        }
      }

      return { status: 'applied' };
    });
  }

  private async compactForSlot(userRef: string): Promise<void> {
    await this.db.transaction(async trx => {
      await this.compactInTrx(trx, userRef);
      const countRes = await trx(TABLE)
        .where({ user_ref: userRef })
        .count<{ count: string }[]>('* as count')
        .first();
      if (Number(countRes?.count ?? 0) >= this.maxMemoriesPerUser) {
        const shortTermRows = await trx<MemoryRow>(TABLE)
          .where({ user_ref: userRef, kind: 'short_term' })
          .orderBy('id', 'asc')
          .forUpdate();
        shortTermRows.sort(
          (a, b) =>
            new Date(a.last_used_at).getTime() -
              new Date(b.last_used_at).getTime() || a.id.localeCompare(b.id),
        );
        const oldest = shortTermRows[0];
        if (oldest) {
          await trx(TABLE).where({ user_ref: userRef, id: oldest.id }).delete();
        }
      }
    });
  }
}
