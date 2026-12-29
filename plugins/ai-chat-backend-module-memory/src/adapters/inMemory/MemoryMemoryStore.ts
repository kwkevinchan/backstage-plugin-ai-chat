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
  MemoryEmbeddingClient,
  MemoryStore,
  MemoryStoreCapabilities,
} from '../../application/ports';
import {
  assertOptionalBoolean,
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
  computeMergedMemoryFields,
  findOrganizationConflicts,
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
  pinnedOfNewMemory,
  pinnedWhenUpdated,
  planNearDuplicateMerges,
  sourceAndKindWhenStoredAgain,
} from '../../domain/retention';
import {
  cosineSimilarity,
  DEFAULT_RRF_K,
  DEFAULT_VECTOR_MIN_SIMILARITY,
  fuseRrfRelevance,
  normalizeFtsRank,
  scoreMemoryCandidate,
} from '../../domain/scoring';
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
  /** Optional embedding client enabling hybrid semantic + token RRF recall. */
  embeddingClient?: MemoryEmbeddingClient;
  /** Minimum cosine similarity for semantic candidates (default 0.35). */
  vectorMinSimilarity?: number;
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
  private readonly embeddingsByUser = new Map<
    string,
    Map<string, readonly number[]>
  >();
  private readonly maxMemoriesPerUser: number;
  private readonly shortTermTtlDays: number;
  private readonly promotionThreshold: number;
  private readonly mergeSimilarityThreshold: number;
  private readonly clock: MemoryClock;
  private readonly embeddingClient?: MemoryEmbeddingClient;
  private readonly vectorMinSimilarity: number;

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
    this.embeddingClient = options?.embeddingClient;
    this.vectorMinSimilarity =
      options?.vectorMinSimilarity ?? DEFAULT_VECTOR_MIN_SIMILARITY;
  }

  private getUserMap(userRef: string): Map<string, MemoryRecord> {
    let map = this.byUser.get(userRef);
    if (!map) {
      map = new Map();
      this.byUser.set(userRef, map);
    }
    return map;
  }

  private getUserEmbeddings(userRef: string): Map<string, readonly number[]> {
    let map = this.embeddingsByUser.get(userRef);
    if (!map) {
      map = new Map();
      this.embeddingsByUser.set(userRef, map);
    }
    return map;
  }

  private async embedBestEffort(
    text: string,
  ): Promise<readonly number[] | undefined> {
    if (!this.embeddingClient) return undefined;
    try {
      const vectors = await this.embeddingClient.embed([text]);
      const vec = vectors[0];
      if (
        Array.isArray(vec) &&
        vec.length === this.embeddingClient.dimensions
      ) {
        return vec;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  async upsert(
    userRef: string,
    input: UpsertMemoryInput,
  ): Promise<UpsertMemoryResult> {
    const user = assertUserRef(userRef);
    const content = normalizeMemoryContent(input.content);
    const requestedKind = assertOptionalMemoryKind(input.kind);
    const requestedPinned = assertOptionalBoolean(input.pinned, 'pinned');
    if (input.source === 'inferred' && requestedPinned === true) {
      throw new InputError('Inferred memories cannot be pinned');
    }

    const embedding = await this.embedBestEffort(content);
    const now = this.clock.now();
    await this.expire(user);

    const map = this.getUserMap(user);
    const embMap = this.getUserEmbeddings(user);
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
      const { source, kind, pinned } = sourceAndKindWhenStoredAgain(
        existing,
        input.source,
        requestedKind,
        requestedPinned,
      );
      const updated: MemoryRecord = {
        ...existing,
        content,
        source,
        kind,
        pinned,
        lastUsedAt: now,
        expiresAt: expiryOf(kind, now, this.shortTermTtlDays),
        sourceSessionId: input.sourceSessionId ?? existing.sourceSessionId,
        sourceRunId: input.sourceRunId ?? existing.sourceRunId,
      };
      map.set(id, updated);
      if (embedding) embMap.set(id, embedding);
      else if (this.embeddingClient) embMap.delete(id);
      return { status: 'stored', memory: cloneRecord(updated) };
    }

    const kind = kindOfNewMemory(input.source, requestedKind);
    const pinned = pinnedOfNewMemory(input.source, kind, requestedPinned);

    // Enforce per-user cap: first compact (evict LRU short-term + merge similar),
    // and reject if all slots are occupied by long-term memories.
    if (map.size >= this.maxMemoriesPerUser) {
      await this.compactForSlot(user);
      if (map.size >= this.maxMemoriesPerUser) {
        return {
          status: 'rejected_full',
          reason: `Personal memory limit (${this.maxMemoriesPerUser}) reached and all remaining memories are long-term. Organize or delete unused memories to store new ones.`,
          limit: this.maxMemoriesPerUser,
        };
      }
    }

    const record: MemoryRecord = {
      id,
      userRef: user,
      content,
      source: input.source,
      kind,
      pinned,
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
    if (embedding) embMap.set(id, embedding);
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

    if (
      patch.content === undefined &&
      patch.kind === undefined &&
      patch.pinned === undefined
    ) {
      throw new InputError(
        'Update requires at least one of content, kind, or pinned',
      );
    }
    const nextContent =
      patch.content !== undefined
        ? normalizeMemoryContent(patch.content)
        : undefined;
    const nextKindInput = assertOptionalMemoryKind(patch.kind);
    const nextPinnedInput = assertOptionalBoolean(patch.pinned, 'pinned');
    const embedding =
      nextContent !== undefined
        ? await this.embedBestEffort(nextContent)
        : undefined;

    const now = this.clock.now();
    const map = this.byUser.get(user);
    if (!map) return undefined;
    const existing = map.get(trimmedId);
    if (!existing || isExpired(existing, now)) {
      return undefined;
    }

    const kind: MemoryKind = nextKindInput ?? existing.kind;
    const pinned = pinnedWhenUpdated(existing, kind, nextPinnedInput);
    const updated: MemoryRecord = {
      ...existing,
      content: nextContent ?? existing.content,
      kind,
      pinned,
      lastUsedAt: now,
      expiresAt: expiryOf(kind, now, this.shortTermTtlDays),
    };
    map.set(trimmedId, updated);
    if (nextContent !== undefined && this.embeddingClient) {
      const embMap = this.getUserEmbeddings(user);
      if (embedding) embMap.set(trimmedId, embedding);
      else embMap.delete(trimmedId);
    }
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
    const embMap = this.embeddingsByUser.get(user);

    let deleted = map.delete(id);
    embMap?.delete(id);
    // Also remove any merged memory that absorbed the deleted id so deleted
    // personal content does not linger under a merged record.
    for (const [otherId, record] of Array.from(map.entries())) {
      if (record.mergedFromIds.includes(id)) {
        map.delete(otherId);
        embMap?.delete(otherId);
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
    const trimmedQuery = typeof query === 'string' ? query.trim() : '';
    const queryTokens = Array.from(new Set(tokenizeForMemory(trimmedQuery)));
    if (queryTokens.length === 0 && (!this.embeddingClient || !trimmedQuery)) {
      return [];
    }

    const now = this.clock.now();
    const map = this.byUser.get(user);
    if (!map) return [];

    const excludeSet = new Set(options?.excludeIds ?? []);
    const eligible: MemoryRecord[] = [];
    for (const record of map.values()) {
      if (isExpired(record, now)) continue;
      if (options?.kind && record.kind !== options.kind) continue;
      if (excludeSet.has(record.id)) continue;
      eligible.push(record);
    }
    if (eligible.length === 0) return [];

    // Full-text token channel.
    const ftsScored: Array<{ record: MemoryRecord; raw: number }> = [];
    if (queryTokens.length > 0) {
      for (const record of eligible) {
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
        ftsScored.push({ record, raw: (matched / queryTokens.length) * tf });
      }
      ftsScored.sort(
        (a, b) => b.raw - a.raw || a.record.id.localeCompare(b.record.id),
      );
    }

    // Optional semantic vector channel.
    let vectorScored: Array<{ record: MemoryRecord; sim: number }> | undefined;
    if (this.embeddingClient && trimmedQuery) {
      const queryVector = await this.embedBestEffort(trimmedQuery);
      if (queryVector) {
        const embMap = this.embeddingsByUser.get(user);
        vectorScored = [];
        if (embMap) {
          for (const record of eligible) {
            const vec = embMap.get(record.id);
            if (!vec) continue;
            const sim = cosineSimilarity(queryVector, vec);
            if (sim >= this.vectorMinSimilarity) {
              vectorScored.push({ record, sim });
            }
          }
          vectorScored.sort(
            (a, b) => b.sim - a.sim || a.record.id.localeCompare(b.record.id),
          );
        }
      }
    }

    const candidates = new Map<
      string,
      {
        record: MemoryRecord;
        ftsRawScore?: number;
        ftsRank?: number;
        vectorRank?: number;
      }
    >();

    ftsScored.forEach((item, index) => {
      candidates.set(item.record.id, {
        record: item.record,
        ftsRawScore: item.raw,
        ftsRank: index + 1,
      });
    });

    if (vectorScored) {
      vectorScored.forEach((item, index) => {
        const existing = candidates.get(item.record.id);
        if (existing) {
          existing.vectorRank = index + 1;
        } else {
          candidates.set(item.record.id, {
            record: item.record,
            vectorRank: index + 1,
          });
        }
      });
    }

    if (candidates.size === 0) return [];

    const hybridActive = vectorScored !== undefined;
    const scored: Array<{ record: MemoryRecord; score: number }> = [];
    for (const candidate of candidates.values()) {
      const relevance = hybridActive
        ? fuseRrfRelevance({
            ftsRank: candidate.ftsRank,
            vectorRank: candidate.vectorRank,
            k: DEFAULT_RRF_K,
          })
        : normalizeFtsRank(candidate.ftsRawScore ?? 0);
      scored.push({
        record: candidate.record,
        score: scoreMemoryCandidate({
          record: candidate.record,
          relevance,
          now,
        }),
      });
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
    const embMap = this.embeddingsByUser.get(user);

    const now = this.clock.now();
    let count = 0;
    for (const [id, record] of Array.from(map.entries())) {
      if (isExpired(record, now)) {
        map.delete(id);
        embMap?.delete(id);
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
    const embMap = this.embeddingsByUser.get(user);

    await this.expire(user);

    // 1. Merge near-duplicate short-term memories.
    const { merges, remaining } = planNearDuplicateMerges(
      Array.from(map.values()).filter(r => r.kind === 'short_term'),
      this.mergeSimilarityThreshold,
    );
    let merged = 0;
    for (const { keeperId, absorbedIds, mergedFromIds, useCount } of merges) {
      Object.assign(map.get(keeperId)!, { mergedFromIds, useCount });
      for (const id of absorbedIds) {
        map.delete(id);
        embMap?.delete(id);
      }
      merged += absorbedIds.length;
    }

    // 2. If still over cap, evict least-recently-used short-term memories.
    //    Long-term memories are never auto-deleted.
    const evictions = pickEvictions(
      remaining,
      map.size - this.maxMemoriesPerUser,
    );
    for (const { id } of evictions) {
      map.delete(id);
      embMap?.delete(id);
    }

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

    const embMap = this.getUserEmbeddings(user);
    for (const change of changes) {
      if (change.type === 'merge') {
        const sourceRecords = change.sources.map(src => map.get(src.id)!);
        const { keeperId, absorbedIds, merged } = computeMergedMemoryFields(
          sourceRecords,
          change.content,
        );
        for (const absorbedId of absorbedIds) {
          map.delete(absorbedId);
          embMap.delete(absorbedId);
        }
        map.set(keeperId, merged);
        if (this.embeddingClient) {
          const vec = await this.embedBestEffort(merged.content);
          if (vec) embMap.set(keeperId, vec);
          else embMap.delete(keeperId);
        }
      } else if (change.type === 'rewrite') {
        const target = map.get(change.sources[0].id)!;
        map.set(target.id, {
          ...target,
          content: change.content,
        });
        if (this.embeddingClient) {
          const vec = await this.embedBestEffort(change.content);
          if (vec) embMap.set(target.id, vec);
          else embMap.delete(target.id);
        }
      } else {
        map.delete(change.sources[0].id);
        embMap.delete(change.sources[0].id);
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
      const embMap = this.embeddingsByUser.get(userRef);
      for (const { id } of pickEvictions(shortTerm, 1)) {
        map.delete(id);
        embMap?.delete(id);
      }
    }
  }
}
