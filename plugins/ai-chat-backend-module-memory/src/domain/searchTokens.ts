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
 * Tokenizes text into normalized ASCII words and CJK bigrams for full-text
 * indexing and near-duplicate similarity checks.
 *
 * @public
 */
export function tokenizeForMemory(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  const asciiMatches = lower.match(ASCII_TOKEN_RE);
  if (asciiMatches) {
    for (const word of asciiMatches) tokens.push(word);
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
 * Builds space-separated search tokens for PostgreSQL `to_tsvector('simple', ...)`.
 *
 * @public
 */
export function buildMemorySearchTokens(text: string): string {
  return tokenizeForMemory(text).join(' ');
}

/**
 * Builds a PostgreSQL `tsquery` expression from a user query string.
 *
 * @public
 */
export function buildMemoryTsQuery(query: string): string | undefined {
  const tokens = Array.from(new Set(tokenizeForMemory(query)));
  if (tokens.length === 0) return undefined;
  return tokens.map(t => `'${t.replace(/'/g, "''")}'`).join(' | ');
}

/**
 * Computes Jaccard token similarity in `[0, 1]` between two strings for
 * near-duplicate compaction.
 *
 * @public
 */
export function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeForMemory(a));
  const setB = new Set(tokenizeForMemory(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}
