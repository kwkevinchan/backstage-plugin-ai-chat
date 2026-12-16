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

import { InputError } from '@backstage/errors';

/**
 * Origin of a personal memory:
 * - `stated`: explicitly typed by the user in their own `user_message.text`.
 * - `inferred`: derived from agent replies, tool outputs, attachments, or references.
 *
 * @public
 */
export type MemorySource = 'stated' | 'inferred';

/**
 * Retention tier of a personal memory.
 *
 * @public
 */
export type MemoryKind = 'short_term' | 'long_term';

/**
 * Stored per-user personal memory record.
 *
 * @public
 */
export interface MemoryRecord {
  id: string;
  userRef: string;
  content: string;
  source: MemorySource;
  kind: MemoryKind;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt?: Date;
  useCount: number;
  sourceSessionId?: string;
  sourceRunId?: string;
  mergedFromIds: string[];
}

/**
 * Input passed to {@link MemoryStore.upsert}.
 *
 * @public
 */
export interface UpsertMemoryInput {
  id?: string;
  content: string;
  source: MemorySource;
  /**
   * Optional explicit retention tier (`long_term` or `short_term`).
   * Defaults to `long_term` for `stated` and `short_term` for `inferred`.
   */
  kind?: MemoryKind;
  sourceSessionId?: string;
  sourceRunId?: string;
}

/**
 * Partial update payload passed to {@link MemoryStore.update}.
 * At least one of `content` or `kind` must be supplied.
 *
 * @public
 */
export interface UpdateMemoryPatch {
  content?: string;
  kind?: MemoryKind;
}

/**
 * Result of {@link MemoryStore.upsert}.
 *
 * @public
 */
export type UpsertMemoryResult =
  | { status: 'stored'; memory: MemoryRecord }
  | { status: 'rejected_full'; reason: string };

/**
 * Options for {@link MemoryStore.search}.
 *
 * @public
 */
export interface MemorySearchOptions {
  kind?: MemoryKind;
  limit?: number;
}

/**
 * Capability flags advertised by a {@link MemoryStore} implementation so
 * Backstage knows whether to run its own TTL/compaction scheduler or delegate
 * lifecycle management to an external memory service.
 *
 * @public
 */
export interface MemoryStoreCapabilities {
  /**
   * When `true`, the backing service manages expiration, promotion, and
   * compaction natively; Backstage skips its own lifecycle tasks.
   */
  managesLifecycle: boolean;
}

/**
 * Injectable clock for deterministic lifecycle tests.
 *
 * @public
 */
export interface MemoryClock {
  now(): Date;
}

/**
 * Maximum character length allowed for a single personal memory's `content`.
 *
 * @public
 */
export const MAX_MEMORY_CONTENT_CHARS = 500;

/**
 * Default lifecycle constants.
 *
 * @public
 */
export const DEFAULT_MAX_MEMORIES_PER_USER = 200;
/** @public */
export const DEFAULT_SHORT_TERM_TTL_DAYS = 30;
/** @public */
export const DEFAULT_PROMOTION_THRESHOLD = 3;
/** @public */
export const DEFAULT_MERGE_SIMILARITY_THRESHOLD = 0.7;

/**
 * Pluggable per-user personal memory storage contract.
 *
 * Every method requires a non-empty `userRef` and is strictly scoped to that
 * user. Cross-user reads and mutations are impossible by construction.
 *
 * @public
 */
export interface MemoryStore {
  readonly capabilities: MemoryStoreCapabilities;
  upsert(
    userRef: string,
    input: UpsertMemoryInput,
  ): Promise<UpsertMemoryResult>;
  update(
    userRef: string,
    id: string,
    patch: UpdateMemoryPatch,
  ): Promise<MemoryRecord | undefined>;
  list(userRef: string): Promise<MemoryRecord[]>;
  delete(userRef: string, id: string): Promise<boolean>;
  search(
    userRef: string,
    query: string,
    options?: MemorySearchOptions,
  ): Promise<MemoryRecord[]>;
  recordUsage(userRef: string, ids: readonly string[]): Promise<void>;
  expire(userRef: string): Promise<number>;
  expireAll?(): Promise<number>;
  compact(userRef: string): Promise<{ evicted: number; merged: number }>;
}

/**
 * Validates that `userRef` is a non-empty string before any store operation.
 *
 * @public
 */
export function assertUserRef(userRef: string): string {
  const trimmed = typeof userRef === 'string' ? userRef.trim() : '';
  if (!trimmed) {
    throw new Error('MemoryStore operation requires a non-empty userRef');
  }
  return trimmed;
}

/**
 * Package-internal content validator enforcing non-empty text and the
 * {@link MAX_MEMORY_CONTENT_CHARS} limit.
 */
export function normalizeMemoryContent(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new InputError('Memory content must be a non-empty string');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InputError('Memory content must not be empty');
  }
  if (trimmed.length > MAX_MEMORY_CONTENT_CHARS) {
    throw new InputError(
      `Memory content must be at most ${MAX_MEMORY_CONTENT_CHARS} characters`,
    );
  }
  return trimmed;
}

/**
 * Package-internal kind validator.
 */
export function assertOptionalMemoryKind(raw: unknown): MemoryKind | undefined {
  if (raw === undefined) return undefined;
  if (raw !== 'short_term' && raw !== 'long_term') {
    throw new InputError(
      'Memory kind must be either "short_term" or "long_term"',
    );
  }
  return raw;
}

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

/** @public */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}
