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
import {
  DEFAULT_STRONG_SIGNAL_RATIO,
  buildSearchTokenText,
  buildTsQueryText,
  hasStrongSignal,
} from './rrf';
import type {
  KnowledgeChunk,
  KnowledgeOutline,
  KnowledgeOutlineSection,
  KnowledgeSearchFilter,
  KnowledgeSearchResult,
  KnowledgeSection,
  KnowledgeSourceType,
  KnowledgeStore,
  ReadSectionOptions,
} from './KnowledgeStore';

const TABLE = 'ai_chat_knowledge_chunks';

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

/**
 * PostgreSQL {@link KnowledgeStore} backed by `tsvector` full-text search
 * with CJK bigram tokenization and pre-ranking entity permission filtering.
 *
 * @public
 */
export class PgKnowledgeStore implements KnowledgeStore {
  private readonly db: Knex;
  private readonly strongSignalRatio: number;
  private readonly topN: number;
  private readonly defaultLimit: number;

  constructor(options: PgKnowledgeStoreOptions) {
    assertPostgresDatabase(options.db);
    this.db = options.db;
    this.strongSignalRatio =
      options.strongSignalRatio ?? DEFAULT_STRONG_SIGNAL_RATIO;
    this.topN = options.topN ?? 20;
    this.defaultLimit = options.defaultLimit ?? 10;
  }

  async index(chunks: readonly KnowledgeChunk[]): Promise<void> {
    if (chunks.length === 0) return;

    const docRefs = Array.from(new Set(chunks.map(c => c.docRef)));
    const now = new Date().toISOString();

    await this.db.transaction(async trx => {
      await trx(TABLE).whereIn('doc_ref', docRefs).delete();

      for (const chunk of chunks) {
        const searchTokens = buildSearchTokenText(
          `${chunk.title} ${chunk.headingPath} ${chunk.content}`,
        );
        await trx(TABLE).insert({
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
        });
      }
    });
  }

  async deleteDocument(docRef: string): Promise<void> {
    await this.db(TABLE).where('doc_ref', docRef).delete();
  }

  async getDocumentHashes(): Promise<Map<string, string>> {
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

  async search(
    query: string,
    filter?: KnowledgeSearchFilter,
  ): Promise<KnowledgeSearchResult[]> {
    if (filter?.entityRefs && filter.entityRefs.length === 0) {
      return [];
    }

    const tsQueryText = buildTsQueryText(query);
    if (!tsQueryText) {
      return [];
    }

    const qb = this.db(TABLE)
      .select<ChunkRow[]>(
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
        this.db.raw(
          "ts_rank_cd(search_tsv, to_tsquery('simple', ?)) AS score",
          [tsQueryText],
        ),
      )
      .whereRaw("search_tsv @@ to_tsquery('simple', ?)", [tsQueryText]);

    applyKnowledgeFilters(qb, filter);

    const rows = await qb
      .orderBy('score', 'desc')
      .orderBy('id', 'asc')
      .limit(this.topN);

    const strong = hasStrongSignal(
      rows.map(r => ({ id: r.id, score: Number(r.score ?? 0) })),
      this.strongSignalRatio,
    );

    const limit = filter?.limit ?? this.defaultLimit;
    const seenSections = new Set<string>();
    const results: KnowledgeSearchResult[] = [];

    for (const row of rows) {
      const sectionKey = `${row.doc_ref}\0${row.section_id}`;
      if (seenSections.has(sectionKey)) continue;
      seenSections.add(sectionKey);

      results.push({
        docRef: row.doc_ref,
        entityRef: row.entity_ref,
        sourceType: row.source_type,
        title: row.title,
        sectionId: row.section_id,
        headingPath: row.heading_path,
        snippet: row.content,
        sectionContent: row.parent_content,
        score: Number(row.score ?? 0),
        ...(strong ? { strongSignal: true } : {}),
      });

      if (results.length >= limit) break;
    }

    return results;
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

    const bySection = new Map<string, KnowledgeOutlineSection>();
    for (const row of rows) {
      if (bySection.has(row.section_id)) continue;
      const parts = row.heading_path.split(' > ');
      bySection.set(row.section_id, {
        sectionId: row.section_id,
        headingPath: row.heading_path,
        heading: parts[parts.length - 1] || row.title,
        level: row.section_level,
      });
    }

    return {
      docRef,
      entityRef: rows[0].entity_ref,
      sourceType: rows[0].source_type,
      title: rows[0].title,
      sections: Array.from(bySection.values()),
    };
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

    const full = row.parent_content;
    const totalChars = full.length;
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit =
      options?.limit !== undefined && options.limit > 0
        ? Math.floor(options.limit)
        : totalChars;
    const slice = full.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    const hasMore = nextOffset < totalChars;

    return {
      docRef: row.doc_ref,
      entityRef: row.entity_ref,
      title: row.title,
      sectionId: row.section_id,
      headingPath: row.heading_path,
      content: slice,
      totalChars,
      offset,
      hasMore,
      ...(hasMore ? { nextOffset } : {}),
    };
  }
}
