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
import {
  computeMemoryRevision,
  normalizeMemoryContent,
  type MemoryKind,
  type MemoryRecord,
  type MemorySource,
} from './memory';
import { isExpired } from './retention';

/**
 * Reference to a source memory record with its optimistic-concurrency content
 * fingerprint (`revision`).
 *
 * @public
 */
export interface MemorySourceRef {
  id: string;
  revision: string;
}

/**
 * Single user-approved organization change submitted to
 * {@link MemoryStore.applyOrganization}.
 *
 * @public
 */
export type OrganizeChangeInput =
  | {
      type: 'merge';
      content: string;
      sources: readonly MemorySourceRef[];
    }
  | {
      type: 'rewrite';
      content: string;
      sources: readonly MemorySourceRef[];
    }
  | {
      type: 'delete';
      sources: readonly MemorySourceRef[];
    };

/**
 * Result of {@link MemoryStore.applyOrganization}.
 *
 * @public
 */
export type ApplyOrganizationResult =
  | { status: 'applied' }
  | { status: 'conflict'; conflictIndices: number[] };

/**
 * Validates and normalizes organization changes before applying them.
 * Rejects malformed items, invalid content lengths, and duplicate source IDs
 * across the entire batch with `InputError`.
 *
 * @internal
 */
export function validateOrganizationChanges(
  changes: readonly unknown[],
): OrganizeChangeInput[] {
  if (!Array.isArray(changes)) {
    throw new InputError('Organization changes must be an array');
  }
  const seenIds = new Set<string>();
  const normalized: OrganizeChangeInput[] = [];

  for (let i = 0; i < changes.length; i++) {
    const raw = changes[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new InputError(`Change at index ${i} must be an object`);
    }
    const obj = raw as Record<string, unknown>;
    const type = obj.type;
    if (type !== 'merge' && type !== 'rewrite' && type !== 'delete') {
      throw new InputError(
        `Change at index ${i} has invalid type; expected "merge", "rewrite", or "delete"`,
      );
    }

    if (!Array.isArray(obj.sources)) {
      throw new InputError(`Change at index ${i} must provide a sources array`);
    }
    const sources: MemorySourceRef[] = [];
    for (const rawSrc of obj.sources) {
      if (!rawSrc || typeof rawSrc !== 'object' || Array.isArray(rawSrc)) {
        throw new InputError(
          `Change at index ${i} contains an invalid source entry`,
        );
      }
      const srcObj = rawSrc as Record<string, unknown>;
      const id = typeof srcObj.id === 'string' ? srcObj.id.trim() : '';
      const revision =
        typeof srcObj.revision === 'string' ? srcObj.revision.trim() : '';
      if (!id || !revision) {
        throw new InputError(
          `Change at index ${i} requires non-empty id and revision on every source`,
        );
      }
      if (seenIds.has(id)) {
        throw new InputError(
          `Memory id "${id}" appears more than once in organization changes`,
        );
      }
      seenIds.add(id);
      sources.push({ id, revision });
    }

    if (type === 'merge') {
      if (sources.length < 2) {
        throw new InputError(
          `Merge change at index ${i} requires at least 2 sources`,
        );
      }
      const content = normalizeMemoryContent(obj.content);
      normalized.push({ type: 'merge', content, sources });
    } else if (type === 'rewrite') {
      if (sources.length !== 1) {
        throw new InputError(
          `Rewrite change at index ${i} requires exactly 1 source`,
        );
      }
      const content = normalizeMemoryContent(obj.content);
      normalized.push({ type: 'rewrite', content, sources });
    } else {
      if (sources.length !== 1) {
        throw new InputError(
          `Delete change at index ${i} requires exactly 1 source`,
        );
      }
      normalized.push({ type: 'delete', sources });
    }
  }

  return normalized;
}

/**
 * The source, kind, and pinned flag of the memory that a merge makes. The
 * preview shows the same values that the merge writes.
 */
export function mergedSourceAndKind(sources: readonly MemoryRecord[]): {
  source: MemorySource;
  kind: MemoryKind;
  pinned: boolean;
} {
  const kind: MemoryKind = sources.some(s => s.kind === 'long_term')
    ? 'long_term'
    : 'short_term';
  return {
    source: sources.every(s => s.source === 'stated') ? 'stated' : 'inferred',
    kind,
    pinned: kind === 'long_term' && sources.some(s => s.pinned),
  };
}

/**
 * Returns the indices of the changes that cannot be applied, because a source
 * memory is gone, expired, or has other content than the preview showed.
 */
export function findOrganizationConflicts(
  changes: readonly OrganizeChangeInput[],
  findMemory: (id: string) => MemoryRecord | undefined,
  now: Date,
): number[] {
  const conflictIndices: number[] = [];
  changes.forEach((change, index) => {
    const hasConflict = change.sources.some(src => {
      const record = findMemory(src.id);
      return (
        !record ||
        isExpired(record, now) ||
        computeMemoryRevision(record.content) !== src.revision
      );
    });
    if (hasConflict) conflictIndices.push(index);
  });
  return conflictIndices;
}

/**
 * Computes the resulting keeper record and absorbed IDs when merging two or
 * more source memories.
 *
 * @internal
 */
export function computeMergedMemoryFields(
  sources: readonly MemoryRecord[],
  content: string,
): {
  keeperId: string;
  absorbedIds: string[];
  merged: MemoryRecord;
} {
  const ordered = [...sources].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  const earliest = ordered[0];
  const others = ordered.slice(1);

  const { source, kind, pinned } = mergedSourceAndKind(sources);

  let expiresAt: Date | undefined;
  if (kind === 'short_term') {
    let maxExpiresMs = -Infinity;
    for (const s of sources) {
      if (s.expiresAt && s.expiresAt.getTime() > maxExpiresMs) {
        maxExpiresMs = s.expiresAt.getTime();
      }
    }
    if (Number.isFinite(maxExpiresMs)) {
      expiresAt = new Date(maxExpiresMs);
    }
  }

  const mergedFromSet = new Set<string>(earliest.mergedFromIds);
  for (const other of others) {
    mergedFromSet.add(other.id);
    for (const absorbed of other.mergedFromIds) {
      mergedFromSet.add(absorbed);
    }
  }
  mergedFromSet.delete(earliest.id);

  let useCount = 0;
  let maxLastUsedMs = earliest.lastUsedAt.getTime();
  for (const s of sources) {
    if (s.useCount > useCount) useCount = s.useCount;
    if (s.lastUsedAt.getTime() > maxLastUsedMs) {
      maxLastUsedMs = s.lastUsedAt.getTime();
    }
  }

  const merged: MemoryRecord = {
    id: earliest.id,
    userRef: earliest.userRef,
    content,
    source,
    kind,
    pinned,
    createdAt: new Date(earliest.createdAt.getTime()),
    lastUsedAt: new Date(maxLastUsedMs),
    ...(expiresAt ? { expiresAt } : {}),
    useCount,
    ...(earliest.sourceSessionId
      ? { sourceSessionId: earliest.sourceSessionId }
      : {}),
    ...(earliest.sourceRunId ? { sourceRunId: earliest.sourceRunId } : {}),
    mergedFromIds: Array.from(mergedFromSet),
  };

  return {
    keeperId: earliest.id,
    absorbedIds: others.map(o => o.id),
    merged,
  };
}
