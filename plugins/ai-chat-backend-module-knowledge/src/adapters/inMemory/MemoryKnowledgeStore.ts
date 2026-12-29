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
  cosineSimilarity,
  DEFAULT_RRF_K,
  DEFAULT_STRONG_SIGNAL_RATIO,
  fuseChunkRankings,
  hasStrongSignal,
  toSectionResults,
  type ScoredChunk,
} from '../../domain/ranking';
import { tokenizeForSearch } from '../../domain/searchTokens';
import { paginateSection } from '../../domain/sectionPage';

/**
 * Options for {@link MemoryKnowledgeStore}.
 *
 * @public
 */
export interface MemoryKnowledgeStoreOptions {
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
}

/**
 * In-memory {@link KnowledgeStore} implementation for unit tests and local
 * verification of the store contract (supporting both full-text and optional
 * vector + RRF hybrid search).
 *
 * @public
 */
export class MemoryKnowledgeStore implements KnowledgeStore {
  private readonly chunksByDoc = new Map<string, KnowledgeChunk[]>();
  private readonly strongSignalRatio: number;
  private readonly topN: number;
  private readonly defaultLimit: number;
  private readonly rrfK: number;
  private readonly embeddingClient?: EmbeddingClient;
  private readonly embeddingSources?: readonly KnowledgeSourceType[];

  constructor(options?: MemoryKnowledgeStoreOptions) {
    this.strongSignalRatio =
      options?.strongSignalRatio ?? DEFAULT_STRONG_SIGNAL_RATIO;
    this.topN = options?.topN ?? 20;
    this.defaultLimit = options?.defaultLimit ?? 10;
    this.rrfK = options?.rrfK ?? DEFAULT_RRF_K;
    this.embeddingClient = options?.embeddingClient;
    this.embeddingSources = options?.embeddingSources;
  }

  async index(chunks: readonly KnowledgeChunk[]): Promise<void> {
    if (chunks.length === 0) return;

    let resolvedChunks: KnowledgeChunk[] = chunks.map(c => ({ ...c }));
    if (this.embeddingClient) {
      const missingIndices: number[] = [];
      const textsToEmbed: string[] = [];
      for (let i = 0; i < resolvedChunks.length; i++) {
        const { embedding, sourceType } = resolvedChunks[i];
        if (!embedding && this.needsEmbedding(sourceType)) {
          missingIndices.push(i);
          textsToEmbed.push(resolvedChunks[i].content);
        }
      }
      if (textsToEmbed.length > 0) {
        const vectors = await this.embeddingClient.embed(textsToEmbed);
        resolvedChunks = resolvedChunks.map(c => ({ ...c }));
        for (let j = 0; j < missingIndices.length; j++) {
          resolvedChunks[missingIndices[j]].embedding = vectors[j];
        }
      }
    }

    const grouped = new Map<string, KnowledgeChunk[]>();
    for (const chunk of resolvedChunks) {
      const list = grouped.get(chunk.docRef);
      if (list) {
        list.push(chunk);
      } else {
        grouped.set(chunk.docRef, [chunk]);
      }
    }
    for (const [docRef, docChunks] of grouped.entries()) {
      this.chunksByDoc.set(docRef, [...docChunks]);
    }
  }

  private needsEmbedding(sourceType: KnowledgeSourceType): boolean {
    return this.embeddingSources?.includes(sourceType) ?? true;
  }

  async deleteDocument(docRef: string): Promise<void> {
    this.chunksByDoc.delete(docRef);
  }

  async getDocumentHashes(): Promise<Map<string, string>> {
    const hashes = new Map<string, string>();
    for (const [docRef, docChunks] of this.chunksByDoc.entries()) {
      if (docChunks.length === 0) continue;
      if (this.embeddingClient) {
        const expectedDim = this.embeddingClient.dimensions;
        const ready = docChunks.every(
          c =>
            !this.needsEmbedding(c.sourceType) ||
            c.embedding?.length === expectedDim,
        );
        hashes.set(docRef, ready ? docChunks[0].contentHash : '');
      } else {
        hashes.set(docRef, docChunks[0].contentHash);
      }
    }
    return hashes;
  }

  async search(
    query: string,
    filter?: KnowledgeSearchFilter,
  ): Promise<KnowledgeSearchResult[]> {
    if (filter?.entityRefs && filter.entityRefs.length === 0) {
      return [];
    }

    const queryTokens = Array.from(new Set(tokenizeForSearch(query)));
    if (queryTokens.length === 0 && !this.embeddingClient) {
      return [];
    }

    const allowedEntities = filter?.entityRefs
      ? new Set(filter.entityRefs)
      : undefined;
    const allowedSources = filter?.sourceTypes
      ? new Set(filter.sourceTypes)
      : undefined;

    const eligible: KnowledgeChunk[] = [];
    for (const docChunks of this.chunksByDoc.values()) {
      for (const chunk of docChunks) {
        if (allowedEntities && !allowedEntities.has(chunk.entityRef)) {
          continue;
        }
        if (allowedSources && !allowedSources.has(chunk.sourceType)) {
          continue;
        }
        eligible.push(chunk);
      }
    }

    // 1. Full-text ranking (topN).
    const ftsScored: ScoredChunk[] = [];
    if (queryTokens.length > 0) {
      for (const chunk of eligible) {
        const chunkTokens = tokenizeForSearch(
          `${chunk.title} ${chunk.headingPath} ${chunk.content}`,
        );
        if (chunkTokens.length === 0) continue;

        const freq = new Map<string, number>();
        for (const t of chunkTokens) {
          freq.set(t, (freq.get(t) ?? 0) + 1);
        }

        let matchedTerms = 0;
        let tfScore = 0;
        for (const qt of queryTokens) {
          const count = freq.get(qt) ?? 0;
          if (count > 0) {
            matchedTerms += 1;
            tfScore += count;
          }
        }
        if (matchedTerms === 0) continue;

        const coverage = matchedTerms / queryTokens.length;
        const score = coverage * tfScore;
        ftsScored.push({ chunk, score });
      }
    }

    ftsScored.sort(
      (a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id),
    );
    const ftsCandidates = ftsScored.slice(0, this.topN);
    const strong = hasStrongSignal(
      ftsCandidates.map(c => ({ id: c.chunk.id, score: c.score })),
      this.strongSignalRatio,
    );

    const limit = filter?.limit ?? this.defaultLimit;

    // 2. If no embedding client is configured, or FTS has a strong signal,
    // return full-text results directly without RRF fusion.
    if (!this.embeddingClient || strong) {
      return toSectionResults(ftsCandidates, limit, strong);
    }

    // 3. Vector ranking (topN) + RRF fusion; fall back to FTS on embed errors.
    let queryVector: number[];
    try {
      [queryVector] = await this.embeddingClient.embed([query]);
    } catch {
      return toSectionResults(ftsCandidates, limit, false);
    }
    const vecScored: ScoredChunk[] = [];
    for (const chunk of eligible) {
      if (!chunk.embedding) continue;
      vecScored.push({
        chunk,
        score: cosineSimilarity(queryVector, chunk.embedding),
      });
    }
    vecScored.sort(
      (a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id),
    );
    const vecCandidates = vecScored.slice(0, this.topN);

    const fusedChunks = fuseChunkRankings(
      [ftsCandidates, vecCandidates],
      this.rrfK,
    );
    return toSectionResults(fusedChunks, limit, false);
  }

  async getOutline(docRef: string): Promise<KnowledgeOutline | undefined> {
    const docChunks = this.chunksByDoc.get(docRef);
    if (!docChunks || docChunks.length === 0) {
      return undefined;
    }

    return buildOutline(docRef, docChunks);
  }

  async readSection(
    docRef: string,
    sectionId: string,
    options?: ReadSectionOptions,
  ): Promise<KnowledgeSection | undefined> {
    const docChunks = this.chunksByDoc.get(docRef);
    if (!docChunks) return undefined;
    const match = docChunks.find(c => c.sectionId === sectionId);
    if (!match) return undefined;
    return paginateSection(match, options);
  }
}
