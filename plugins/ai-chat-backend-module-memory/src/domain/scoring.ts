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

import type { MemoryKind, MemoryRecord, MemorySource } from './memory';

/**
 * Half-life in days for exponential recency decay in personal memory recall
 * ranking.
 */
export const RECENCY_HALF_LIFE_DAYS = 30;

/**
 * Standard Reciprocal Rank Fusion constant (`k = 60`).
 */
export const DEFAULT_RRF_K = 60;

/**
 * Minimum cosine similarity required for a semantic vector candidate to enter
 * recall scoring when it did not match full-text search.
 */
export const DEFAULT_VECTOR_MIN_SIMILARITY = 0.35;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Normalizes a non-negative PostgreSQL `ts_rank_cd` (or token relevance) score
 * into `[0, 1)` via `raw / (1 + raw)`.
 */
export function normalizeFtsRank(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw / (1 + raw);
}

/**
 * Computes Reciprocal Rank Fusion relevance normalized to `[0, 1]` from
 * 1-based FTS and/or vector ranks (`k = 60`).
 */
export function fuseRrfRelevance(options: {
  ftsRank?: number;
  vectorRank?: number;
  k?: number;
}): number {
  const k = options.k ?? DEFAULT_RRF_K;
  let rrf = 0;
  if (options.ftsRank !== undefined && options.ftsRank >= 1) {
    rrf += 1 / (k + options.ftsRank);
  }
  if (options.vectorRank !== undefined && options.vectorRank >= 1) {
    rrf += 1 / (k + options.vectorRank);
  }
  const maxRrf = 2 / (k + 1);
  return Math.max(0, Math.min(1, rrf / maxRrf));
}

/**
 * Computes exponential recency decay in `(0, 1]` with a 30-day half-life
 * based on `lastUsedAt`.
 */
export function computeRecencyDecay(lastUsedAt: Date, now: Date): number {
  const ageDays = Math.max(
    0,
    (now.getTime() - lastUsedAt.getTime()) / MS_PER_DAY,
  );
  return Math.exp((-Math.LN2 * ageDays) / RECENCY_HALF_LIFE_DAYS);
}

/**
 * Computes intrinsic memory importance in `[0.2, 1.0]` combining base
 * source/kind weight and logarithmically saturated usage frequency bonus.
 */
export function computeMemoryImportance(
  record: Pick<MemoryRecord, 'source' | 'kind' | 'useCount'>,
): number {
  const base = importanceBase(record.source, record.kind);
  const useCount = Math.max(0, record.useCount);
  const freqBonus = 0.3 * Math.min(1, Math.log1p(useCount) / Math.log1p(10));
  return Math.min(1, base + freqBonus);
}

function importanceBase(source: MemorySource, kind: MemoryKind): number {
  if (source === 'stated' && kind === 'long_term') return 0.7;
  if (source === 'inferred' && kind === 'long_term') return 0.5;
  if (source === 'stated' && kind === 'short_term') return 0.4;
  return 0.2;
}

/**
 * Computes the three-dimensional recall score:
 * `0.65 * relevance + 0.20 * recencyDecay + 0.15 * importance`.
 */
export function scoreMemoryCandidate(input: {
  record: Pick<MemoryRecord, 'source' | 'kind' | 'useCount' | 'lastUsedAt'>;
  relevance: number;
  now: Date;
}): number {
  const relevance = Math.max(0, Math.min(1, input.relevance));
  const recencyDecay = computeRecencyDecay(input.record.lastUsedAt, input.now);
  const importance = computeMemoryImportance(input.record);
  return 0.65 * relevance + 0.2 * recencyDecay + 0.15 * importance;
}

/**
 * Computes cosine similarity in `[-1, 1]` between two equal-length vectors.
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
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
