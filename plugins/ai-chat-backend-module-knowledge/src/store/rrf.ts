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

const CJK_RUN_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+/g;
const ASCII_TOKEN_RE = /[a-z0-9]+(?:[._-][a-z0-9]+)*/g;

/**
 * Tokenizes text into normalized lowercase ASCII words and CJK character
 * bigrams (plus single characters for 1-char CJK runs) so PostgreSQL
 * `tsvector('simple', ...)` and in-memory search handle both English and CJK
 * queries consistently.
 *
 * @public
 */
export function tokenizeForSearch(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  const asciiMatches = lower.match(ASCII_TOKEN_RE);
  if (asciiMatches) {
    for (const word of asciiMatches) {
      tokens.push(word);
    }
  }

  const cjkMatches = lower.match(CJK_RUN_RE);
  if (cjkMatches) {
    for (const run of cjkMatches) {
      if (run.length === 1) {
        tokens.push(run);
        continue;
      }
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

/**
 * Formats {@link tokenizeForSearch} output into a space-separated string ready
 * for `to_tsvector('simple', ...)`.
 *
 * @public
 */
export function buildSearchTokenText(text: string): string {
  return tokenizeForSearch(text).join(' ');
}

/**
 * Builds a `tsquery` expression string (tokens joined by `|`) from a user
 * query, returning `undefined` if the query yields no searchable tokens.
 *
 * @public
 */
export function buildTsQueryText(query: string): string | undefined {
  const tokens = Array.from(new Set(tokenizeForSearch(query)));
  if (tokens.length === 0) return undefined;
  return tokens.map(t => `'${t.replace(/'/g, "''")}'`).join(' | ');
}

/**
 * Formats a numeric vector as a PostgreSQL `pgvector` literal (`[v1,v2,...]`),
 * rejecting empty vectors or non-finite values.
 *
 * @public
 */
export function formatPgVector(vector: readonly number[]): string {
  if (vector.length === 0) {
    throw new Error('Embedding vector must not be empty');
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new Error(`Embedding vector contains non-finite value at ${i}`);
    }
  }
  return `[${vector.join(',')}]`;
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
