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
  addDays,
  type MemoryKind,
  type MemoryRecord,
  type MemorySource,
} from './memory';
import { jaccardSimilarity } from './searchTokens';

/** Whether a memory is over its date. Long-term memories do not expire. */
export function isExpired(
  record: Pick<MemoryRecord, 'kind' | 'expiresAt'>,
  now: Date,
): boolean {
  return (
    record.kind === 'short_term' &&
    record.expiresAt !== undefined &&
    record.expiresAt.getTime() <= now.getTime()
  );
}

/** The date when a memory of `kind` that is used at `now` expires. */
export function expiryOf(
  kind: MemoryKind,
  now: Date,
  shortTermTtlDays: number,
): Date | undefined {
  return kind === 'long_term' ? undefined : addDays(now, shortTermTtlDays);
}

/** The kind of a new memory. */
export function kindOfNewMemory(
  source: MemorySource,
  requestedKind: MemoryKind | undefined,
): MemoryKind {
  return requestedKind ?? (source === 'stated' ? 'long_term' : 'short_term');
}

/**
 * Resolves `pinned` for a newly created memory.
 *
 * - Background `inferred` memories are always `pinned = false`.
 * - `short_term` memories cannot be pinned (explicit `pinned: true` throws `InputError`).
 * - `stated` memories default to `pinned = false`.
 */
export function pinnedOfNewMemory(
  source: MemorySource,
  kind: MemoryKind,
  requestedPinned: boolean | undefined,
): boolean {
  if (source === 'inferred') {
    if (requestedPinned === true) {
      throw new InputError('Inferred memories cannot be pinned');
    }
    return false;
  }
  if (requestedPinned === true && kind !== 'long_term') {
    throw new InputError('Only long_term memories can be pinned');
  }
  return requestedPinned === true;
}

/**
 * The source, kind, and pinned flag of a memory that is stored again. `stated`
 * and `long_term` are kept unless the caller asks for a kind. Demoting to
 * `short_term` clears `pinned`; explicitly requesting `pinned: true` on a
 * `short_term` memory throws `InputError`.
 */
export function sourceAndKindWhenStoredAgain(
  existing: Pick<MemoryRecord, 'source' | 'kind' | 'pinned'>,
  source: MemorySource,
  requestedKind: MemoryKind | undefined,
  requestedPinned?: boolean,
): Pick<MemoryRecord, 'source' | 'kind' | 'pinned'> {
  const nextSource: MemorySource =
    source === 'stated' || existing.source === 'stated' ? 'stated' : 'inferred';
  const nextKind: MemoryKind =
    requestedKind ??
    (source === 'stated' || existing.kind === 'long_term'
      ? 'long_term'
      : 'short_term');

  let nextPinned: boolean;
  if (source === 'inferred') {
    if (requestedPinned === true) {
      throw new InputError('Inferred memories cannot be pinned');
    }
    nextPinned = nextKind === 'long_term' ? Boolean(existing.pinned) : false;
  } else if (requestedPinned !== undefined) {
    if (requestedPinned && nextKind !== 'long_term') {
      throw new InputError('Only long_term memories can be pinned');
    }
    nextPinned = requestedPinned;
  } else {
    nextPinned = nextKind === 'long_term' ? Boolean(existing.pinned) : false;
  }

  return {
    source: nextSource,
    kind: nextKind,
    pinned: nextPinned,
  };
}

/**
 * Resolves the next `pinned` flag for {@link MemoryStore.update}.
 *
 * - Rejects `pinned: true` when the resulting `kind` is `short_term`.
 * - Automatically clears `pinned = false` when demoting to `short_term`.
 */
export function pinnedWhenUpdated(
  existing: Pick<MemoryRecord, 'pinned'>,
  nextKind: MemoryKind,
  requestedPinned: boolean | undefined,
): boolean {
  if (requestedPinned === true && nextKind !== 'long_term') {
    throw new InputError('Only long_term memories can be pinned');
  }
  if (nextKind !== 'long_term') {
    return false;
  }
  return requestedPinned !== undefined ? requestedPinned : existing.pinned;
}

/**
 * Counts one use. A use gives a short-term memory a new expiry date, and makes
 * it long-term when it reaches `promotionThreshold`.
 */
export function countUse(
  record: Pick<MemoryRecord, 'kind' | 'useCount'>,
  now: Date,
  promotionThreshold: number,
  shortTermTtlDays: number,
): Pick<MemoryRecord, 'kind' | 'useCount' | 'lastUsedAt' | 'expiresAt'> {
  const useCount = record.useCount + 1;
  const kind = useCount >= promotionThreshold ? 'long_term' : record.kind;
  return {
    kind,
    useCount,
    lastUsedAt: now,
    expiresAt: expiryOf(kind, now, shortTermTtlDays),
  };
}

/** Sorts the most recently used memory first. */
export function byLastUseDescending(a: MemoryRecord, b: MemoryRecord): number {
  return (
    b.lastUsedAt.getTime() - a.lastUsedAt.getTime() || a.id.localeCompare(b.id)
  );
}

/**
 * Finds near-duplicates among the short-term memories of a user. The most
 * recently used memory of each group is the keeper, and takes the ids and the
 * highest use count of the others.
 */
export function planNearDuplicateMerges(
  shortTerm: readonly MemoryRecord[],
  similarityThreshold: number,
): {
  merges: Array<{
    keeperId: string;
    absorbedIds: string[];
    mergedFromIds: string[];
    useCount: number;
  }>;
  remaining: MemoryRecord[];
} {
  const ordered = [...shortTerm].sort(byLastUseDescending);
  const removed = new Set<string>();
  const merges = [];

  for (let i = 0; i < ordered.length; i++) {
    const keeper = ordered[i];
    if (removed.has(keeper.id)) continue;
    const absorbedIds: string[] = [];
    let mergedFromIds = keeper.mergedFromIds;
    let useCount = keeper.useCount;

    for (let j = i + 1; j < ordered.length; j++) {
      const dup = ordered[j];
      if (removed.has(dup.id)) continue;
      if (
        jaccardSimilarity(keeper.content, dup.content) >= similarityThreshold
      ) {
        mergedFromIds = Array.from(
          new Set([...mergedFromIds, dup.id, ...dup.mergedFromIds]),
        );
        useCount = Math.max(useCount, dup.useCount);
        removed.add(dup.id);
        absorbedIds.push(dup.id);
      }
    }

    if (absorbedIds.length > 0) {
      merges.push({
        keeperId: keeper.id,
        absorbedIds,
        mergedFromIds,
        useCount,
      });
    }
  }

  return { merges, remaining: ordered.filter(m => !removed.has(m.id)) };
}

/** Picks the `count` least recently used of the short-term memories. */
export function pickEvictions(
  shortTerm: readonly MemoryRecord[],
  count: number,
): MemoryRecord[] {
  return [...shortTerm]
    .sort(
      (a, b) =>
        a.lastUsedAt.getTime() - b.lastUsedAt.getTime() ||
        a.id.localeCompare(b.id),
    )
    .slice(0, Math.max(0, count));
}
