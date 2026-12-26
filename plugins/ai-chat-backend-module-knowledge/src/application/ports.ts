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

import type {
  KnowledgeChunk,
  KnowledgeOutline,
  KnowledgeSearchFilter,
  KnowledgeSearchResult,
  KnowledgeSection,
  ReadSectionOptions,
} from '../domain/knowledge';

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

/**
 * Client interface for generating dense text embeddings.
 *
 * @public
 */
export interface EmbeddingClient {
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}
