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

import { randomUUID } from 'node:crypto';
import { InputError } from '@backstage/errors';
import type {
  MemoryClock,
  MemoryStore,
  MemoryStoreCapabilities,
} from '../../application/ports';
import {
  assertOptionalMemoryKind,
  assertUserRef,
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_MERGE_SIMILARITY_THRESHOLD,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
  normalizeMemoryContent,
  type MemoryKind,
  type MemoryRecord,
  type MemorySearchOptions,
  type UpdateMemoryPatch,
  type UpsertMemoryInput,
  type UpsertMemoryResult,
} from '../../domain/memory';
import {
  findOrganizationConflicts,
  computeMergedMemoryFields,
  validateOrganizationChanges,
  type ApplyOrganizationResult,
  type OrganizeChangeInput,
} from '../../domain/organization';
import {
  byLastUseDescending,
  countUse,
  expiryOf,
  isExpired,
  kindOfNewMemory,
  pickEvictions,
  planNearDuplicateMerges,
  sourceAndKindWhenStoredAgain,
} from '../../domain/retention';
import { tokenizeForMemory } from '../../domain/searchTokens';

/**
 * Options for {@link MemoryMemoryStore}.
 *
 * @public
 */
export interface MemoryMemoryStoreOptions {
  maxMemoriesPerUser?: number;
  shortTermTtlDays?: number;
  promotionThreshold?: number;
  mergeSimilarityThreshold?: number;
  clock?: MemoryClock;
}

function cloneRecord(record: MemoryRecord): MemoryRecord {
  return {
    ...record,
    createdAt: new Date(record.createdAt.getTime()),
    lastUsedAt: new Date(record.lastUsedAt.getTime()),
    ...(record.expiresAt
      ? { expiresAt: new Date(record.expiresAt.getTime()) }
      : {}),
    mergedFromIds: [...record.mergedFromIds],
  };
}

/**
 * In-memory {@link MemoryStore} implementation for unit tests and contract
 * verification.
 *
 * @public
 */
export class MemoryMemoryStore implements MemoryStore {
  readonly capabilities: MemoryStoreCapabilities = {
    managesLifecycle: false,
  };

  private readonly byUser = new Map<string, Map<string, MemoryRecord>>();
  private readonly maxMemoriesPerUser: number;
  private readonly shortTermTtlDays: number;
  private readonly promotionThreshold: number;
  private readonly mergeSimilarityThreshold: number;
  private readonly clock: MemoryClock;

  constructor(options?: MemoryMemoryStoreOptions) {
    this.maxMemoriesPerUser =
      options?.maxMemoriesPerUser ?? DEFAULT_MAX_MEMORIES_PER_USER;
    this.shortTermTtlDays =
      options?.shortTermTtlDays ?? DEFAULT_SHORT_TERM_TTL_DAYS;
    this.promotionThreshold =
      options?.promotionThreshold ?? DEFAULT_PROMOTION_THRESHOLD;
    this.mergeSimilarityThreshold =
      options?.mergeSimilarityThreshold ?? DEFAULT_MERGE_SIMILARITY_THRESHOLD;
    this.clock = options?.clock ?? { now: () => new Date() };
  }

  private getUserMap(userRef: string): Map<string, MemoryRecord> {
    let map = this.byUser.get(userRef);
    if (!map) {
      map = new Map();
      this.byUser.set(userRef, map);
    }
    return map;
  }

  async upsert(
    userRef: string,
    input: UpsertMemoryInput,
  ): Promise<UpsertMemoryResult> {
    const user = assertUserRef(userRef);
    const content = normalizeMemoryContent(input.content);
    const requestedKind = assertOptionalMemoryKind(input.kind);

    const now = this.clock.now();
    await this.expire(user);

    const map = this.getUserMap(user);
    const normalizedContent = content.toLowerCase();
    let existing = input.id ? map.get(input.id) : undefined;
    if (!existing && !input.id) {
      for (const candidate of map.values()) {
        if (candidate.content.trim().toLowerCase() === normalizedContent) {
          existing = candidate;
          break;
        }
      }
    }
    const id = existing?.id ?? input.id ?? randomUUID();

    if (existing) {
      const { source, kind } = sourceAndKindWhenStoredAgain(
        existing,
        input.source,
        requestedKind,
      );
      const updated: MemoryRecord = {
        ...existing,
        content,
        source,
        kind,
        lastUsedAt: now,
        expiresAt: expiryOf(kind, now, this.shortTermTtlDays),
        sourceSessionId: input.sourceSessionId ?? existing.sourceSessionId,
        sourceRunId: input.sourceRunId ?? existing.sourceRunId,
      };
      map.set(id, updated);
      return { status: 'stored', memory: cloneRecord(updated) };
    }

    // Enforce per-user cap: first compact (evict LRU short-term + merge similar),
    // and reject if all slots are occupied by long-term memories.
    if (map.size >= this.maxMemoriesPerUser) {
      await this.compactForSlot(user);
      if (map.size >= this.maxMemoriesPerUser) {
        return {
          status: 'rejected_full',
          reason: `Personal memory limit (${this.maxMemoriesPerUser}) reached and all remaining memories are long-term. Delete unused memories to store new ones.`,
        };
      }
    }

    const kind = kindOfNewMemory(input.source, requestedKind);
    const record: MemoryRecord = {
      id,
      userRef: user,
      content,
      source: input.source,
      kind,
      createdAt: now,
      lastUsedAt: now,
      expiresAt: expiryOf(kind, now, this.shortTermTtlDays),
      useCount: 0,
      ...(input.sourceSessionId
        ? { sourceSessionId: input.sourceSessionId }
        : {}),
      ...(input.sourceRunId ? { sourceRunId: input.sourceRunId } : {}),
      mergedFromIds: [],
    };
    map.set(id, record);
    return { status: 'stored', memory: cloneRecord(record) };
  }

  async update(
    userRef: string,
    id: string,
    patch: UpdateMemoryPatch,
  ): Promise<MemoryRecord | undefined> {
    const user = assertUserRef(userRef);
    const trimmedId = typeof id === 'string' ? id.trim() : '';
    if (!trimmedId) return undefined;

    if (patch.content === undefined && patch.kind === undefined) {
      throw new InputError('Update requires at least one of content or kind');
    }
    const nextContent =
      patch.content !== undefined
        ? normalizeMemoryContent(patch.content)
        : undefined;
    const nextKindInput = assertOptionalMemoryKind(patch.kind);

    const now = this.clock.now();
    const map = this.byUser.get(user);
    if (!map) return undefined;
    const existing = map.get(trimmedId);
    if (!existing || isExpired(existing, now)) {
      return undefined;
    }

    const kind: MemoryKind = nextKindInput ?? existing.kind;
    const updated: MemoryRecord = {
      ...existing,
      content: nextContent ?? existing.content,
      kind,
      lastUsedAt: now,
      expiresAt: expiryOf(kind, now, this.shortTermTtlDays),
    };
    map.set(trimmedId, updated);
    return cloneRecord(updated);
  }

  async list(userRef: string): Promise<MemoryRecord[]> {
    const user = assertUserRef(userRef);
    const now = this.clock.now();
    const map = this.byUser.get(user);
    if (!map) return [];
    return Array.from(map.values())
      .filter(r => !isExpired(r, now))
      .sort(byLastUseDescending)
      .map(cloneRecord);
  }

  async delete(userRef: string, id: string): Promise<boolean> {
    const user = assertUserRef(userRef);
    const map = this.byUser.get(user);
    if (!map) return false;

    let deleted = map.delete(id);
    // Also remove any merged memory that absorbed the deleted id so deleted
    // personal content does not linger under a merged record.
    for (const [otherId, record] of Array.from(map.entries())) {
      if (record.mergedFromIds.includes(id)) {
        map.delete(otherId);
        deleted = true;
      }
    }
    return deleted;
  }

  async search(
    userRef: string,
    query: string,
    options?: MemorySearchOptions,
  ): Promise<MemoryRecord[]> {
    const user = assertUserRef(userRef);
    const queryTokens = Array.from(new Set(tokenizeForMemory(query)));
    if (queryTokens.length === 0) return [];

    const now = this.clock.now();
    const map = this.byUser.get(user);
    if (!map) return [];

    const scored: Array<{ record: MemoryRecord; score: number }> = [];
    for (const record of map.values()) {
      if (isExpired(record, now)) continue;
      if (options?.kind && record.kind !== options.kind) continue;

      const tokens = tokenizeForMemory(record.content);
      if (tokens.length === 0) continue;

      const freq = new Map<string, number>();
      for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);

      let matched = 0;
      let tf = 0;
      for (const qt of queryTokens) {
        const count = freq.get(qt) ?? 0;
        if (count > 0) {
          matched += 1;
          tf += count;
        }
      }
      if (matched === 0) continue;
      scored.push({ record, score: (matched / queryTokens.length) * tf });
    }

    scored.sort(
      (a, b) => b.score - a.score || a.record.id.localeCompare(b.record.id),
    );
    const limit = options?.limit ?? 10;
    return scored.slice(0, limit).map(s => cloneRecord(s.record));
  }

  async recordUsage(userRef: string, ids: readonly string[]): Promise<void> {
    const user = assertUserRef(userRef);
    const map = this.byUser.get(user);
    if (!map || ids.length === 0) return;

    const now = this.clock.now();
    const uniqueIds = new Set(ids);
    for (const id of uniqueIds) {
      const record = map.get(id);
      if (!record || isExpired(record, now)) continue;
      Object.assign(
        record,
        countUse(record, now, this.promotionThreshold, this.shortTermTtlDays),
      );
    }
  }

  async expire(userRef: string): Promise<number> {
    const user = assertUserRef(userRef);
    const map = this.byUser.get(user);
    if (!map) return 0;

    const now = this.clock.now();
    let count = 0;
    for (const [id, record] of Array.from(map.entries())) {
      if (isExpired(record, now)) {
        map.delete(id);
        count += 1;
      }
    }
    return count;
  }

  async expireAll(): Promise<number> {
    let total = 0;
    for (const userRef of this.byUser.keys()) {
      total += await this.expire(userRef);
    }
    return total;
  }

  async compact(userRef: string): Promise<{ evicted: number; merged: number }> {
    const user = assertUserRef(userRef);
    const map = this.byUser.get(user);
    if (!map) return { evicted: 0, merged: 0 };

    await this.expire(user);

    // 1. Merge near-duplicate short-term memories.
    const { merges, remaining } = planNearDuplicateMerges(
      Array.from(map.values()).filter(r => r.kind === 'short_term'),
      this.mergeSimilarityThreshold,
    );
    let merged = 0;
    for (const { keeperId, absorbedIds, mergedFromIds, useCount } of merges) {
      Object.assign(map.get(keeperId)!, { mergedFromIds, useCount });
      for (const id of absorbedIds) map.delete(id);
      merged += absorbedIds.length;
    }

    // 2. If still over cap, evict least-recently-used short-term memories.
    //    Long-term memories are never auto-deleted.
    const evictions = pickEvictions(
      remaining,
      map.size - this.maxMemoriesPerUser,
    );
    for (const { id } of evictions) map.delete(id);

    return { evicted: evictions.length, merged };
  }

  async applyOrganization(
    userRef: string,
    rawChanges: readonly OrganizeChangeInput[],
  ): Promise<ApplyOrganizationResult> {
    const user = assertUserRef(userRef);
    const changes = validateOrganizationChanges(rawChanges);
    if (changes.length === 0) {
      return { status: 'applied' };
    }

    const now = this.clock.now();
    const map = this.byUser.get(user);
    const conflictIndices = findOrganizationConflicts(
      changes,
      id => map?.get(id),
      now,
    );

    if (conflictIndices.length > 0 || !map) {
      return { status: 'conflict', conflictIndices };
    }

    for (const change of changes) {
      if (change.type === 'merge') {
        const sourceRecords = change.sources.map(src => map.get(src.id)!);
        const { keeperId, absorbedIds, merged } = computeMergedMemoryFields(
          sourceRecords,
          change.content,
        );
        for (const absorbedId of absorbedIds) {
          map.delete(absorbedId);
        }
        map.set(keeperId, merged);
      } else if (change.type === 'rewrite') {
        const target = map.get(change.sources[0].id)!;
        map.set(target.id, {
          ...target,
          content: change.content,
        });
      } else {
        map.delete(change.sources[0].id);
      }
    }

    return { status: 'applied' };
  }

  private async compactForSlot(userRef: string): Promise<void> {
    const map = this.getUserMap(userRef);
    await this.compact(userRef);
    // If still at the cap (not strictly over, but no free slot for the new
    // memory), evict the single least-recently-used short-term memory.
    if (map.size >= this.maxMemoriesPerUser) {
      const shortTerm = Array.from(map.values()).filter(
        r => r.kind === 'short_term',
      );
      for (const { id } of pickEvictions(shortTerm, 1)) map.delete(id);
    }
  }
}
