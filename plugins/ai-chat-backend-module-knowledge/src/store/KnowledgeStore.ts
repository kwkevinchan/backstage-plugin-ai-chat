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

/**
 * Origin of an indexed knowledge document.
 *
 * @public
 */
export type KnowledgeSourceType = 'techdocs' | 'catalog';

/**
 * One small (~256-token) searchable chunk belonging to a parent section of a
 * document.
 *
 * @public
 */
export interface KnowledgeChunk {
  /** Deterministic identifier of the chunk (e.g. `${docRef}#${sectionId}#${index}`). */
  id: string;
  /** Document reference (e.g. `techdocs:component:default/payments/deploy`). */
  docRef: string;
  /** Backstage entity ref that owns this document (used for permission filtering). */
  entityRef: string;
  /** Document source type (`techdocs` or `catalog`). */
  sourceType: KnowledgeSourceType;
  /** Human-readable title of the document. */
  title: string;
  /** Identifier of the parent section within the document. */
  sectionId: string;
  /** Zero-based order of the section within the document outline. */
  sectionOrder: number;
  /** Heading level of the section (1 = `#`, 2 = `##`, etc.). */
  sectionLevel: number;
  /** Full heading path from document root to this section (e.g. `Service A > Deploy > Rollback`). */
  headingPath: string;
  /** Small chunk text with heading path prepended, used for indexing and matching. */
  content: string;
  /** Full text of the parent section, returned when this chunk matches. */
  parentContent: string;
  /** Content hash of the document for incremental sync. */
  contentHash: string;
  /** Optional dense embedding vector for pgvector / hybrid search. */
  embedding?: readonly number[];
}

/**
 * Filter passed to {@link KnowledgeStore.search}. Permission filtering is
 * applied before ranking via `entityRefs`.
 *
 * @public
 */
export interface KnowledgeSearchFilter {
  /**
   * Allowlisted Backstage entity refs readable by the caller.
   * When provided as an empty array `[]`, search returns no results.
   * When omitted, no entity filter is applied.
   */
  entityRefs?: readonly string[];
  /** Optional filter on document source types. */
  sourceTypes?: readonly KnowledgeSourceType[];
  /** Maximum number of sections to return. */
  limit?: number;
}

/**
 * One matched section returned by {@link KnowledgeStore.search}.
 *
 * @public
 */
export interface KnowledgeSearchResult {
  docRef: string;
  entityRef: string;
  sourceType: KnowledgeSourceType;
  title: string;
  sectionId: string;
  headingPath: string;
  /** Matched chunk snippet. */
  snippet: string;
  /** Full parent section content. */
  sectionContent: string;
  /** Relevance or RRF score (higher is better). */
  score: number;
  /** True when the result was returned directly by strong-signal detection. */
  strongSignal?: boolean;
}

/**
 * One heading entry in a document outline.
 *
 * @public
 */
export interface KnowledgeOutlineSection {
  sectionId: string;
  headingPath: string;
  heading: string;
  level: number;
}

/**
 * Heading tree of a single indexed document.
 *
 * @public
 */
export interface KnowledgeOutline {
  docRef: string;
  entityRef: string;
  sourceType: KnowledgeSourceType;
  title: string;
  sections: KnowledgeOutlineSection[];
}

/**
 * Options for reading a section with pagination.
 *
 * @public
 */
export interface ReadSectionOptions {
  /** Character offset to start reading from. Defaults to `0`. */
  offset?: number;
  /** Maximum number of characters to return. */
  limit?: number;
}

/**
 * Paginated content of a single section.
 *
 * @public
 */
export interface KnowledgeSection {
  docRef: string;
  entityRef: string;
  title: string;
  sectionId: string;
  headingPath: string;
  content: string;
  totalChars: number;
  offset: number;
  hasMore: boolean;
  nextOffset?: number;
}

/**
 * Pluggable storage interface for knowledge retrieval.
 *
 * Permission resolution, caller identity, and sync scheduling stay in the
 * Backstage adapter layer so alternative backends (e.g. Onyx, Cognee) can
 * implement this interface without rewriting Backstage integration.
 *
 * @public
 */
export interface KnowledgeStore {
  /**
   * Indexes chunks, replacing any existing chunks for the `docRef`s present in
   * `chunks`.
   */
  index(chunks: readonly KnowledgeChunk[]): Promise<void>;

  /** Deletes all indexed chunks belonging to `docRef`. */
  deleteDocument(docRef: string): Promise<void>;

  /** Returns a map of `docRef -> contentHash` for incremental sync. */
  getDocumentHashes(): Promise<Map<string, string>>;

  /** Searches indexed chunks and returns matched parent sections. */
  search(
    query: string,
    filter?: KnowledgeSearchFilter,
  ): Promise<KnowledgeSearchResult[]>;

  /** Returns the heading outline of `docRef`, or `undefined` if not indexed. */
  getOutline(docRef: string): Promise<KnowledgeOutline | undefined>;

  /**
   * Returns the paginated text of `sectionId` in `docRef`, or `undefined` if
   * not found.
   */
  readSection(
    docRef: string,
    sectionId: string,
    options?: ReadSectionOptions,
  ): Promise<KnowledgeSection | undefined>;
}
