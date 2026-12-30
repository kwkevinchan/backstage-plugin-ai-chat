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

import type { Knex } from 'knex';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type { EmbeddingClient, KnowledgeStore } from '../../application/ports';
import type {
  KnowledgeChunk,
  KnowledgeOutline,
  KnowledgeSearchFilter,
  KnowledgeSearchResult,
  KnowledgeSection,
  KnowledgeSourceType,
  ReadSectionOptions,
} from '../../domain/knowledge';
import { buildOutline } from '../../domain/outline';
import {
  DEFAULT_RRF_K,
  DEFAULT_STRONG_SIGNAL_RATIO,
  fuseChunkRankings,
  hasStrongSignal,
  toSectionResults,
  type ScoredChunk,
} from '../../domain/ranking';
import {
  buildSearchTokenText,
  buildTsQueryText,
  formatPgVector,
} from '../../domain/searchTokens';
import { paginateSection } from '../../domain/sectionPage';
import { requirePgVectorSchema, TABLE } from './pgVectorSchema';

/**
 * Migration history table dedicated to the knowledge module so it never
 * collides with `ai-chat-backend`'s `knex_migrations` table.
 *
 * @public
 */
export const KNOWLEDGE_MIGRATIONS_TABLE = 'knex_migrations_knowledge';

/**
 * Fails fast when the configured Knex database is SQLite, because `tsvector`
 * full-text search requires PostgreSQL.
 *
 * @public
 */
export function assertPostgresDatabase(db: Knex): void {
  const client = String(db.client?.config?.client ?? '').toLowerCase();
  if (client.includes('sqlite')) {
    throw new Error(
      `Knowledge module requires PostgreSQL (tsvector full-text search is not supported on SQLite client "${client}").`,
    );
  }
}

/**
 * Applies `entityRefs` and `sourceTypes` pre-ranking filters to a Knex query
 * builder. Exported for reuse by other PostgreSQL retrieval modules.
 *
 * @public
 */
export function applyKnowledgeFilters(
  qb: Knex.QueryBuilder,
  filter?: Pick<KnowledgeSearchFilter, 'entityRefs' | 'sourceTypes'>,
): Knex.QueryBuilder {
  if (filter?.entityRefs && filter.entityRefs.length > 0) {
    qb.whereIn('entity_ref', [...filter.entityRefs]);
  }
  if (filter?.sourceTypes && filter.sourceTypes.length > 0) {
    qb.whereIn('source_type', [...filter.sourceTypes]);
  }
  return qb;
}

/**
 * Options for {@link PgKnowledgeStore}.
 *
 * @public
 */
export interface PgKnowledgeStoreOptions {
  db: Knex;
  strongSignalRatio?: number;
  topN?: number;
  defaultLimit?: number;
  rrfK?: number;
  embeddingClient?: EmbeddingClient;
  /**
   * Source types that get vectors. Other source types are indexed for full-text
   * search only. Omitted: all source types.
   */
  embeddingSources?: readonly KnowledgeSourceType[];
  logger?: Pick<LoggerService, 'warn'>;
}

interface ChunkRow {
  id: string;
  doc_ref: string;
  entity_ref: string;
  source_type: KnowledgeSourceType;
  title: string;
  section_id: string;
  section_order: number;
  section_level: number;
  heading_path: string;
  content: string;
  parent_content: string;
  content_hash: string;
  score?: number;
}

function rowToChunk(row: ChunkRow): KnowledgeChunk {
  return {
    id: row.id,
    docRef: row.doc_ref,
    entityRef: row.entity_ref,
    sourceType: row.source_type,
    title: row.title,
    sectionId: row.section_id,
    sectionOrder: row.section_order,
    sectionLevel: row.section_level,
    headingPath: row.heading_path,
    content: row.content,
    parentContent: row.parent_content,
    contentHash: row.content_hash,
  };
}

function rowToScoredChunk(row: ChunkRow): ScoredChunk {
  return { chunk: rowToChunk(row), score: Number(row.score ?? 0) };
}

const SELECT_COLUMNS = [
  'id',
  'doc_ref',
  'entity_ref',
  'source_type',
  'title',
  'section_id',
  'section_order',
  'section_level',
  'heading_path',
  'content',
  'parent_content',
  'content_hash',
] as const;

/**
 * PostgreSQL {@link KnowledgeStore} backed by `tsvector` full-text search
 * (with CJK bigram tokenization) and optional `pgvector` hybrid retrieval with
 * RRF fusion, strong-signal bypass, and full-text fallback on embedding errors.
 *
 * @public
 */
export class PgKnowledgeStore implements KnowledgeStore {
  private readonly db: Knex;
  private readonly strongSignalRatio: number;
  private readonly topN: number;
  private readonly defaultLimit: number;
  private readonly rrfK: number;
  private readonly embeddingClient?: EmbeddingClient;
  private readonly embeddingSources?: readonly KnowledgeSourceType[];
  private readonly logger?: Pick<LoggerService, 'warn'>;
  private quotedVectorSchema?: string;

  constructor(options: PgKnowledgeStoreOptions) {
    assertPostgresDatabase(options.db);
    this.db = options.db;
    this.strongSignalRatio =
      options.strongSignalRatio ?? DEFAULT_STRONG_SIGNAL_RATIO;
    this.topN = options.topN ?? 20;
    this.defaultLimit = options.defaultLimit ?? 10;
    this.rrfK = options.rrfK ?? DEFAULT_RRF_K;
    this.embeddingClient = options.embeddingClient;
    this.embeddingSources = options.embeddingSources;
    this.logger = options.logger;
  }

  private async vectorSchema(): Promise<string> {
    this.quotedVectorSchema ??= await requirePgVectorSchema(this.db);
    return this.quotedVectorSchema;
  }

  async index(chunks: readonly KnowledgeChunk[]): Promise<void> {
    if (chunks.length === 0) return;

    const vectors: Array<readonly number[] | undefined> = chunks.map(
      c => c.embedding,
    );
    if (this.embeddingClient) {
      const missingIndices: number[] = [];
      const textsToEmbed: string[] = [];
      for (let i = 0; i < chunks.length; i++) {
        if (
          !vectors[i] &&
          (this.embeddingSources?.includes(chunks[i].sourceType) ?? true)
        ) {
          missingIndices.push(i);
          textsToEmbed.push(chunks[i].content);
        }
      }
      if (textsToEmbed.length > 0) {
        const computed = await this.embeddingClient.embed(textsToEmbed);
        for (let j = 0; j < missingIndices.length; j++) {
          vectors[missingIndices[j]] = computed[j];
        }
      }
    }

    const docRefs = Array.from(new Set(chunks.map(c => c.docRef)));
    const now = new Date().toISOString();
    // Looked up outside the transaction so it never waits for a second
    // connection while one is held.
    const vectorSchema = vectors.some(Boolean)
      ? await this.vectorSchema()
      : undefined;

    await this.db.transaction(async trx => {
      await trx(TABLE).whereIn('doc_ref', docRefs).delete();

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vec = vectors[i];
        const searchTokens = buildSearchTokenText(
          `${chunk.title} ${chunk.headingPath} ${chunk.content}`,
        );

        const row: Record<string, unknown> = {
          id: chunk.id,
          doc_ref: chunk.docRef,
          entity_ref: chunk.entityRef,
          source_type: chunk.sourceType,
          title: chunk.title,
          section_id: chunk.sectionId,
          section_order: chunk.sectionOrder,
          section_level: chunk.sectionLevel,
          heading_path: chunk.headingPath,
          content: chunk.content,
          parent_content: chunk.parentContent,
          search_tokens: searchTokens,
          search_tsv: trx.raw("to_tsvector('simple', ?)", [searchTokens]),
          content_hash: chunk.contentHash,
          updated_at: now,
        };

        if (vec) {
          row.embedding = trx.raw(`?::${vectorSchema}.vector`, [
            formatPgVector(vec),
          ]);
        }

        await trx(TABLE).insert(row);
      }
    });
  }

  async deleteDocument(docRef: string): Promise<void> {
    await this.db(TABLE).where('doc_ref', docRef).delete();
  }

  async getDocumentHashes(): Promise<Map<string, string>> {
    if (!this.embeddingClient) {
      const rows = await this.db(TABLE)
        .distinct('doc_ref', 'content_hash')
        .select<{ doc_ref: string; content_hash: string }[]>(
          'doc_ref',
          'content_hash',
        );
      const map = new Map<string, string>();
      for (const row of rows) {
        map.set(row.doc_ref, row.content_hash);
      }
      return map;
    }

    // When embeddings are enabled, treat documents that have any NULL or
    // wrong-dimension embedding as changed (empty sentinel hash) so the next
    // sync re-indexes them while still tracking the docRef for deletion.
    // Documents of a source without vectors are always ready.
    const { dimensions } = this.embeddingClient;
    const vectorSchema = await this.vectorSchema();
    const hasVector = `embedding IS NOT NULL AND ${vectorSchema}.vector_dims(embedding) = ?`;
    const embeddingsReady = this.embeddingSources
      ? this.db.raw(
          `BOOL_AND(NOT (source_type = ANY(?::text[])) OR (${hasVector})) AS embeddings_ready`,
          [[...this.embeddingSources], dimensions],
        )
      : this.db.raw(`BOOL_AND(${hasVector}) AS embeddings_ready`, [dimensions]);
    const rows = (await this.db(TABLE)
      .select(
        'doc_ref',
        this.db.raw('MAX(content_hash) AS content_hash'),
        embeddingsReady,
      )
      .groupBy('doc_ref')) as Array<{
      doc_ref: string;
      content_hash: string;
      embeddings_ready: boolean;
    }>;

    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(row.doc_ref, row.embeddings_ready ? row.content_hash : '');
    }
    return map;
  }

  async search(
    query: string,
    filter?: KnowledgeSearchFilter,
  ): Promise<KnowledgeSearchResult[]> {
    if (filter?.entityRefs && filter.entityRefs.length === 0) {
      return [];
    }

    const tsQueryText = buildTsQueryText(query);
    if (!tsQueryText && !this.embeddingClient) {
      return [];
    }

    const limit = filter?.limit ?? this.defaultLimit;

    // 1. Run full-text search first so strong-signal hits bypass embedding
    //    requests altogether and embedding outages fall back cleanly to FTS.
    const ftsCandidates = tsQueryText
      ? await this.queryFullText(tsQueryText, filter)
      : [];
    const strong = hasStrongSignal(
      ftsCandidates.map(({ chunk, score }) => ({ id: chunk.id, score })),
      this.strongSignalRatio,
    );

    if (!this.embeddingClient || strong) {
      return toSectionResults(ftsCandidates, limit, strong);
    }

    // 2. Try embedding the query and running vector retrieval; fall back to
    //    the already-fetched full-text results if the embedding service fails.
    let vectorLiteral: string;
    try {
      const [queryVector] = await this.embeddingClient.embed([query]);
      vectorLiteral = formatPgVector(queryVector);
    } catch (err) {
      this.logger?.warn(
        `Knowledge query embedding failed; falling back to full-text search: ${String(
          err,
        )}`,
      );
      return toSectionResults(ftsCandidates, limit, false);
    }

    const vecCandidates = await this.queryVector(vectorLiteral, filter);
    const fused = fuseChunkRankings([ftsCandidates, vecCandidates], this.rrfK);
    return toSectionResults(fused, limit, false);
  }

  private async queryFullText(
    tsQueryText: string,
    filter: KnowledgeSearchFilter | undefined,
  ): Promise<ScoredChunk[]> {
    const qb = this.db(TABLE)
      .select<ChunkRow[]>(
        ...SELECT_COLUMNS,
        this.db.raw(
          "ts_rank_cd(search_tsv, to_tsquery('simple', ?))::double precision AS score",
          [tsQueryText],
        ),
      )
      .whereRaw("search_tsv @@ to_tsquery('simple', ?)", [tsQueryText]);

    applyKnowledgeFilters(qb, filter);

    const rows: ChunkRow[] = await qb
      .orderBy('score', 'desc')
      .orderBy('id', 'asc')
      .limit(this.topN);
    return rows.map(rowToScoredChunk);
  }

  private async queryVector(
    vectorLiteral: string,
    filter: KnowledgeSearchFilter | undefined,
  ): Promise<ScoredChunk[]> {
    const vectorSchema = await this.vectorSchema();
    const distance = `embedding OPERATOR(${vectorSchema}.<=>) ?::${vectorSchema}.vector`;
    const qb = this.db(TABLE)
      .select<ChunkRow[]>(
        ...SELECT_COLUMNS,
        this.db.raw(`(1 - (${distance}))::double precision AS score`, [
          vectorLiteral,
        ]),
      )
      .whereNotNull('embedding');

    applyKnowledgeFilters(qb, filter);

    const rows: ChunkRow[] = await qb
      .orderByRaw(`${distance} ASC`, [vectorLiteral])
      .orderBy('id', 'asc')
      .limit(this.topN);
    return rows.map(rowToScoredChunk);
  }

  async getOutline(docRef: string): Promise<KnowledgeOutline | undefined> {
    const rows = await this.db(TABLE)
      .where('doc_ref', docRef)
      .select<ChunkRow[]>(
        'doc_ref',
        'entity_ref',
        'source_type',
        'title',
        'section_id',
        'section_order',
        'section_level',
        'heading_path',
      )
      .orderBy('section_order', 'asc');

    if (rows.length === 0) return undefined;

    return buildOutline(docRef, rows.map(rowToChunk));
  }

  async readSection(
    docRef: string,
    sectionId: string,
    options?: ReadSectionOptions,
  ): Promise<KnowledgeSection | undefined> {
    const row = await this.db(TABLE)
      .where({ doc_ref: docRef, section_id: sectionId })
      .first<ChunkRow>(
        'doc_ref',
        'entity_ref',
        'title',
        'section_id',
        'heading_path',
        'parent_content',
      );

    if (!row) return undefined;
    return paginateSection(rowToChunk(row), options);
  }
}
