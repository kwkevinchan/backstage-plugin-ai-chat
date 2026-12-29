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

import { createHash } from 'node:crypto';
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
  /**
   * Whether this memory is pinned into the stable Core prefix block. Only
   * `long_term` memories may be pinned.
   */
  pinned: boolean;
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
  /**
   * Optional Core pinning flag. Defaults to `false`. Only `long_term` memories
   * may be pinned; `inferred` memories are never pinned.
   */
  pinned?: boolean;
  sourceSessionId?: string;
  sourceRunId?: string;
}

/**
 * Partial update payload passed to {@link MemoryStore.update}.
 * At least one of `content`, `kind`, or `pinned` must be supplied.
 *
 * @public
 */
export interface UpdateMemoryPatch {
  content?: string;
  kind?: MemoryKind;
  pinned?: boolean;
}

/**
 * Result of {@link MemoryStore.upsert}.
 *
 * @public
 */
export type UpsertMemoryResult =
  | { status: 'stored'; memory: MemoryRecord }
  | {
      status: 'rejected_full';
      reason: string;
      /** How many memories a user can have. */
      limit?: number;
    };

/**
 * Options for {@link MemoryStore.search}.
 *
 * @public
 */
export interface MemorySearchOptions {
  kind?: MemoryKind;
  limit?: number;
  /** Optional memory IDs to exclude from results (e.g. already injected Core memories). */
  excludeIds?: readonly string[];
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
 * Computes a deterministic content-only fingerprint used as the optimistic
 * concurrency `revision` during memory organization. Ignores `lastUsedAt`,
 * `useCount`, and `kind` so concurrent chats do not cause false conflicts.
 *
 * @public
 */
export function computeMemoryRevision(content: string): string {
  return createHash('sha256')
    .update(content, 'utf8')
    .digest('hex')
    .slice(0, 16);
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
    throw Object.assign(
      new InputError(
        `Memory content must be at most ${MAX_MEMORY_CONTENT_CHARS} characters`,
      ),
      { code: 'MEMORY_TOO_LONG', params: { max: MAX_MEMORY_CONTENT_CHARS } },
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

/**
 * Package-internal optional boolean validator.
 */
export function assertOptionalBoolean(
  raw: unknown,
  field: string,
): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'boolean') {
    throw new InputError(`Memory ${field} must be a boolean`);
  }
  return raw;
}

/** @public */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}
