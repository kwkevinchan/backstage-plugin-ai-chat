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
import type { LoggerService } from '@backstage/backend-plugin-api';
import { InputError } from '@backstage/errors';
import type { Knex } from 'knex';
import type {
  MemoryClock,
  MemoryEmbeddingClient,
  MemoryStore,
  MemoryStoreCapabilities,
} from '../../application/ports';
import {
  assertOptionalBoolean,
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
  pinnedOfNewMemory,
  pinnedWhenUpdated,
  planNearDuplicateMerges,
  sourceAndKindWhenStoredAgain,
} from '../../domain/retention';
import {
  DEFAULT_RRF_K,
  DEFAULT_VECTOR_MIN_SIMILARITY,
  fuseRrfRelevance,
  normalizeFtsRank,
  scoreMemoryCandidate,
} from '../../domain/scoring';
import { buildMemoryTsQuery } from '../../domain/searchTokens';
import {
  contentColumns,
  formatVectorLiteral,
  parseMergedIds,
  rowToRecord,
  TABLE,
  type MemoryRow,
} from './memoryRow';
import { applyOrganizationChanges } from './pgMemoryOrganization';
import { requirePgVectorSchema } from './pgMemoryVectorSchema';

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
  /** Optional embedding client enabling hybrid pgvector + FTS recall. */
  embeddingClient?: MemoryEmbeddingClient;
  /** Minimum cosine similarity for semantic candidates (default 0.35). */
  vectorMinSimilarity?: number;
  /** Optional logger for non-fatal embedding degradation diagnostics. */
  logger?: Pick<LoggerService, 'warn' | 'debug'>;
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

function errorNameOf(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

/**
 * PostgreSQL {@link MemoryStore} implementation with dedicated table, strict
 * per-user scoping, `tsvector` full-text search (ASCII + CJK bigrams),
 * optional pgvector hybrid RRF recall, three-dimensional weighted scoring,
 * transactional per-user advisory locking, and full lifecycle management.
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
  private readonly embeddingClient?: MemoryEmbeddingClient;
  private readonly vectorMinSimilarity: number;
  private readonly logger?: Pick<LoggerService, 'warn' | 'debug'>;
  private quotedVectorSchema?: string;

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
    this.embeddingClient = options.embeddingClient;
    this.vectorMinSimilarity =
      options.vectorMinSimilarity ?? DEFAULT_VECTOR_MIN_SIMILARITY;
    this.logger = options.logger;
  }

  private async vectorSchema(): Promise<string> {
    this.quotedVectorSchema ??= await requirePgVectorSchema(this.db);
    return this.quotedVectorSchema;
  }

  private async embedBestEffort(
    text: string,
  ): Promise<readonly number[] | null | undefined> {
    if (!this.embeddingClient) return undefined;
    try {
      const vectors = await this.embeddingClient.embed([text]);
      const vec = vectors[0];
      if (
        Array.isArray(vec) &&
        vec.length === this.embeddingClient.dimensions
      ) {
        return vec;
      }
      this.logger?.warn('Memory embedding returned unexpected vector length');
      return null;
    } catch (err) {
      this.logger?.warn(
        'Memory embedding failed; continuing without semantic vector',
        { errorName: errorNameOf(err) },
      );
      return null;
    }
  }

  async upsert(
    userRef: string,
    input: UpsertMemoryInput,
  ): Promise<UpsertMemoryResult> {
    const user = assertUserRef(userRef);
    const content = normalizeMemoryContent(input.content);
    const requestedKind = assertOptionalMemoryKind(input.kind);
    const requestedPinned = assertOptionalBoolean(input.pinned, 'pinned');
    if (input.source === 'inferred' && requestedPinned === true) {
      throw new InputError('Inferred memories cannot be pinned');
    }

    // Compute optional embedding outside the per-user advisory lock so network
    // latency never holds database locks.
    const embedding = await this.embedBestEffort(content);
    // Looked up outside the transaction so it never waits for a second
    // connection while one is held.
    const vectorSchema = embedding ? await this.vectorSchema() : undefined;
    const now = this.clock.now();

    return this.db.transaction(async trx => {
      // Serialize expire -> check -> compact -> insert per user so concurrent
      // upserts can never exceed `maxMemoriesPerUser`.
      await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [
        `ai-chat-memory:${user}`,
      ]);

      await trx(TABLE)
        .where({ user_ref: user, kind: 'short_term' })
        .whereNotNull('expires_at')
        .andWhere('expires_at', '<=', now)
        .delete();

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

      if (existingRow) {
        const existingId = existingRow.id;
        const { source, kind, pinned } = sourceAndKindWhenStoredAgain(
          existingRow,
          input.source,
          requestedKind,
          requestedPinned,
        );

        await trx(TABLE)
          .where({ user_ref: user, id: existingId })
          .update({
            ...contentColumns(trx, content, embedding, vectorSchema),
            source,
            kind,
            pinned,
            last_used_at: now,
            expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
            source_session_id:
              input.sourceSessionId ?? existingRow.source_session_id,
            source_run_id: input.sourceRunId ?? existingRow.source_run_id,
          });

        const updated = await trx<MemoryRow>(TABLE)
          .where({ user_ref: user, id: existingId })
          .first();
        return { status: 'stored', memory: rowToRecord(updated!) };
      }

      const kind = kindOfNewMemory(input.source, requestedKind);
      const pinned = pinnedOfNewMemory(input.source, kind, requestedPinned);

      if ((await countMemories(trx, user)) >= this.maxMemoriesPerUser) {
        await this.compactInTrx(trx, user, this.maxMemoriesPerUser - 1);
        if ((await countMemories(trx, user)) >= this.maxMemoriesPerUser) {
          return {
            status: 'rejected_full',
            reason: `Personal memory limit (${this.maxMemoriesPerUser}) reached and all remaining memories are long-term. Organize or delete unused memories to store new ones.`,
            limit: this.maxMemoriesPerUser,
          };
        }
      }

      const id = input.id ?? randomUUID();

      await trx(TABLE).insert({
        id,
        user_ref: user,
        ...contentColumns(trx, content, embedding, vectorSchema),
        source: input.source,
        kind,
        pinned,
        created_at: now,
        last_used_at: now,
        expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
        use_count: 0,
        source_session_id: input.sourceSessionId ?? null,
        source_run_id: input.sourceRunId ?? null,
        merged_from_ids: '[]',
      });

      const inserted = await trx<MemoryRow>(TABLE)
        .where({ user_ref: user, id })
        .first();
      return { status: 'stored', memory: rowToRecord(inserted!) };
    });
  }

  async update(
    userRef: string,
    id: string,
    patch: UpdateMemoryPatch,
  ): Promise<MemoryRecord | undefined> {
    const user = assertUserRef(userRef);
    const trimmedId = typeof id === 'string' ? id.trim() : '';
    if (!trimmedId) return undefined;

    if (
      patch.content === undefined &&
      patch.kind === undefined &&
      patch.pinned === undefined
    ) {
      throw new InputError(
        'Update requires at least one of content, kind, or pinned',
      );
    }
    const nextContentInput =
      patch.content !== undefined
        ? normalizeMemoryContent(patch.content)
        : undefined;
    const nextKindInput = assertOptionalMemoryKind(patch.kind);
    const nextPinnedInput = assertOptionalBoolean(patch.pinned, 'pinned');

    const embedding =
      nextContentInput !== undefined
        ? await this.embedBestEffort(nextContentInput)
        : undefined;
    const vectorSchema = embedding ? await this.vectorSchema() : undefined;

    const now = this.clock.now();
    return this.db.transaction(async trx => {
      const existing = await trx<MemoryRow>(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .forUpdate()
        .first();
      if (!existing || isExpired(rowToRecord(existing), now)) return undefined;

      const kind: MemoryKind = nextKindInput ?? existing.kind;
      const pinned = pinnedWhenUpdated(existing, kind, nextPinnedInput);

      const updateFields: Record<string, unknown> = {
        kind,
        pinned,
        last_used_at: now,
        expires_at: expiryOf(kind, now, this.shortTermTtlDays) ?? null,
        ...(nextContentInput !== undefined
          ? contentColumns(trx, nextContentInput, embedding, vectorSchema)
          : {}),
      };

      await trx(TABLE)
        .where({ user_ref: user, id: trimmedId })
        .update(updateFields);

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
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';
    const tsQuery = buildMemoryTsQuery(trimmedQuery);
    if (!tsQuery && (!this.embeddingClient || !trimmedQuery)) return [];

    const now = this.clock.now();
    const limit = options?.limit ?? 10;
    const candidateLimit = Math.max(limit * 4, 40);
    const excludeIds = (options?.excludeIds ?? []).filter(Boolean);

    type FtsRow = MemoryRow & { fts_score: number };
    let ftsRows: FtsRow[] = [];
    if (tsQuery) {
      const ftsQb = this.db<MemoryRow>(TABLE)
        .select(
          '*',
          this.db.raw(
            "ts_rank_cd(search_tsv, to_tsquery('simple', ?))::double precision AS fts_score",
            [tsQuery],
          ),
        )
        .where('user_ref', user)
        .whereRaw("search_tsv @@ to_tsquery('simple', ?)", [tsQuery])
        .andWhere(notExpired(now));

      if (options?.kind) {
        ftsQb.andWhere('kind', options.kind);
      }
      if (excludeIds.length > 0) {
        ftsQb.whereNotIn('id', excludeIds);
      }

      ftsRows = (await ftsQb
        .orderBy('fts_score', 'desc')
        .orderBy('id', 'asc')
        .limit(candidateLimit)) as FtsRow[];
    }

    type VectorRow = MemoryRow & { similarity: number };
    let vectorRows: VectorRow[] | undefined;
    if (this.embeddingClient && trimmedQuery) {
      const queryVector = await this.embedBestEffort(trimmedQuery);
      if (queryVector) {
        try {
          const vecLiteral = formatVectorLiteral(queryVector);
          const vectorSchema = await this.vectorSchema();
          const distance = `embedding OPERATOR(${vectorSchema}.<=>) ?::${vectorSchema}.vector`;
          const vecQb = this.db<MemoryRow>(TABLE)
            .select(
              '*',
              this.db.raw(
                `(1 - (${distance}))::double precision AS similarity`,
                [vecLiteral],
              ),
            )
            .where('user_ref', user)
            .whereNotNull('embedding')
            .andWhere(notExpired(now))
            .whereRaw(`(1 - (${distance})) >= ?`, [
              vecLiteral,
              this.vectorMinSimilarity,
            ]);

          if (options?.kind) {
            vecQb.andWhere('kind', options.kind);
          }
          if (excludeIds.length > 0) {
            vecQb.whereNotIn('id', excludeIds);
          }

          vectorRows = (await vecQb
            .orderByRaw(`${distance} ASC`, [vecLiteral])
            .orderBy('id', 'asc')
            .limit(candidateLimit)) as VectorRow[];
        } catch (err) {
          this.logger?.warn(
            'Memory pgvector search failed; falling back to full-text search',
            { errorName: errorNameOf(err) },
          );
          vectorRows = undefined;
        }
      }
    }

    const candidates = new Map<
      string,
      {
        record: MemoryRecord;
        ftsRawScore?: number;
        ftsRank?: number;
        vectorRank?: number;
      }
    >();

    ftsRows.forEach((row, index) => {
      candidates.set(row.id, {
        record: rowToRecord(row),
        ftsRawScore: Number(row.fts_score ?? 0),
        ftsRank: index + 1,
      });
    });

    if (vectorRows) {
      vectorRows.forEach((row, index) => {
        const existing = candidates.get(row.id);
        if (existing) {
          existing.vectorRank = index + 1;
        } else {
          candidates.set(row.id, {
            record: rowToRecord(row),
            vectorRank: index + 1,
          });
        }
      });
    }

    if (candidates.size === 0) return [];

    const hybridActive = vectorRows !== undefined;
    const scored: Array<{ record: MemoryRecord; score: number }> = [];
    for (const candidate of candidates.values()) {
      const relevance = hybridActive
        ? fuseRrfRelevance({
            ftsRank: candidate.ftsRank,
            vectorRank: candidate.vectorRank,
            k: DEFAULT_RRF_K,
          })
        : normalizeFtsRank(candidate.ftsRawScore ?? 0);
      scored.push({
        record: candidate.record,
        score: scoreMemoryCandidate({
          record: candidate.record,
          relevance,
          now,
        }),
      });
    }

    scored.sort(
      (a, b) => b.score - a.score || a.record.id.localeCompare(b.record.id),
    );
    return scored.slice(0, limit).map(s => s.record);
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

    let embeddingsByIndex: Map<number, readonly number[] | null> | undefined;
    if (this.embeddingClient) {
      embeddingsByIndex = new Map();
      for (let i = 0; i < changes.length; i++) {
        const change = changes[i];
        if (change.type === 'merge' || change.type === 'rewrite') {
          const vec = await this.embedBestEffort(change.content);
          embeddingsByIndex.set(i, vec ?? null);
        }
      }
    }

    const vectorSchema = [...(embeddingsByIndex?.values() ?? [])].some(Boolean)
      ? await this.vectorSchema()
      : undefined;

    const now = this.clock.now();
    return this.db.transaction(trx =>
      applyOrganizationChanges(
        trx,
        user,
        changes,
        now,
        embeddingsByIndex,
        vectorSchema,
      ),
    );
  }
}
