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

import type { KnowledgeChunk, KnowledgeSearchResult } from './knowledge';

/**
 * Default RRF smoothing constant (`k = 60`).
 *
 * @public
 */
export const DEFAULT_RRF_K = 60;

/**
 * Default ratio between rank #1 and rank #2 full-text scores above which
 * full-text results are returned directly without RRF fusion.
 *
 * @public
 */
export const DEFAULT_STRONG_SIGNAL_RATIO = 2;

/**
 * Ranked item shape consumed by {@link computeRrfScores}.
 *
 * @public
 */
export interface RankedItem {
  id: string;
  score: number;
}

/**
 * Fused item returned by {@link computeRrfScores}.
 *
 * @public
 */
export interface RrfScoredItem {
  id: string;
  score: number;
}

/**
 * Computes Reciprocal Rank Fusion scores across multiple ranked lists:
 * `score(id) = sum(1 / (k + rank))`, where `rank` is 1-based.
 *
 * Exported as a pure helper so other modules (such as memory retrieval) can
 * reuse RRF fusion without depending on the knowledge module being installed.
 *
 * @public
 */
export function computeRrfScores(
  rankedLists: readonly (readonly RankedItem[])[],
  k: number = DEFAULT_RRF_K,
): RrfScoredItem[] {
  const scores = new Map<string, number>();
  for (const list of rankedLists) {
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const rank = i + 1;
      scores.set(item.id, (scores.get(item.id) ?? 0) + 1 / (k + rank));
    }
  }
  return Array.from(scores.entries())
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/**
 * Returns true when the top full-text score is strongly ahead of the second
 * result (`top1 >= ratio * top2` when there are at least 2 results, or when
 * there is a single positive result).
 *
 * @public
 */
export function hasStrongSignal(
  ranked: readonly RankedItem[],
  ratio: number = DEFAULT_STRONG_SIGNAL_RATIO,
): boolean {
  if (ranked.length === 0) return false;
  if (ranked[0].score <= 0) return false;
  if (ranked.length === 1) return true;
  if (ranked[1].score <= 0) return true;
  return ranked[0].score >= ratio * ranked[1].score;
}

/**
 * Computes cosine similarity in `[-1, 1]` between two equal-length vectors,
 * returning `0` when either vector has zero norm or lengths differ.
 *
 * @public
 */
export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/** A chunk with its full-text, vector, or fused score. */
export type ScoredChunk = { chunk: KnowledgeChunk; score: number };

/** Fuses the full-text and the vector ranking of chunks with RRF. */
export function fuseChunkRankings(
  rankings: readonly (readonly ScoredChunk[])[],
  k: number,
): ScoredChunk[] {
  const chunkById = new Map<string, KnowledgeChunk>();
  for (const { chunk } of rankings.flat()) chunkById.set(chunk.id, chunk);
  return computeRrfScores(
    rankings.map(list =>
      list.map(({ chunk, score }) => ({ id: chunk.id, score })),
    ),
    k,
  ).map(({ id, score }) => ({ chunk: chunkById.get(id)!, score }));
}

/** Keeps the best chunk of each section, up to `limit` sections. */
export function toSectionResults(
  candidates: readonly ScoredChunk[],
  limit: number,
  strong: boolean,
): KnowledgeSearchResult[] {
  const seenSections = new Set<string>();
  const results: KnowledgeSearchResult[] = [];

  for (const { chunk, score } of candidates) {
    const sectionKey = `${chunk.docRef}\0${chunk.sectionId}`;
    if (seenSections.has(sectionKey)) continue;
    seenSections.add(sectionKey);

    results.push({
      docRef: chunk.docRef,
      entityRef: chunk.entityRef,
      sourceType: chunk.sourceType,
      title: chunk.title,
      sectionId: chunk.sectionId,
      headingPath: chunk.headingPath,
      snippet: chunk.content,
      sectionContent: chunk.parentContent,
      score,
      ...(strong ? { strongSignal: true } : {}),
    });

    if (results.length >= limit) break;
  }

  return results;
}
