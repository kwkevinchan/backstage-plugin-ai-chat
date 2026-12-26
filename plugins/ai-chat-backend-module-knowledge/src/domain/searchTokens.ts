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
