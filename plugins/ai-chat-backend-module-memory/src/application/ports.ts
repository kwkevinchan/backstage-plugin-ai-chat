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

import type {
  MemoryRecord,
  MemorySearchOptions,
  UpdateMemoryPatch,
  UpsertMemoryInput,
  UpsertMemoryResult,
} from '../domain/memory';
import type {
  ApplyOrganizationResult,
  OrganizeChangeInput,
} from '../domain/organization';
import type {
  ExtractedMemoryCandidate,
  MemoryExtractionInput,
} from '../domain/trustBoundary';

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
  applyOrganization?(
    userRef: string,
    changes: readonly OrganizeChangeInput[],
  ): Promise<ApplyOrganizationResult>;
}

/**
 * Optional dense-vector embedding client for hybrid semantic + full-text
 * personal memory recall.
 *
 * @public
 */
export interface MemoryEmbeddingClient {
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

/**
 * Extracts personal memory candidates from a completed run's items.
 *
 * @public
 */
export interface MemoryExtractor {
  extract(
    input: MemoryExtractionInput,
    options?: { signal?: AbortSignal },
  ): Promise<ExtractedMemoryCandidate[]>;
}

/**
 * Input passed to a {@link MemoryTextGenerator}.
 *
 * @public
 */
export interface MemoryTextGenerationInput {
  system: string;
  prompt: string;
  signal?: AbortSignal;
  timeoutSeconds?: number;
}

/**
 * Minimal model text-generation interface shared by memory extraction and
 * memory organization.
 *
 * @public
 */
export interface MemoryTextGenerator {
  generateText(input: MemoryTextGenerationInput): Promise<string>;
}

/**
 * Queued run awaiting background personal memory extraction.
 *
 * @public
 */
export interface ExtractionQueueItem {
  runId: string;
  sessionId: string;
  userRef: string;
  enqueuedAt: Date;
  attempts: number;
}

/**
 * Queue interface used by `onRunEnd` (enqueue only) and the background
 * extraction scheduler worker.
 *
 * @public
 */
export interface MemoryExtractionQueue {
  enqueue(item: {
    runId: string;
    sessionId: string;
    userRef: string;
  }): Promise<void>;
  listPending(limit?: number): Promise<ExtractionQueueItem[]>;
  markProcessed(runId: string): Promise<void>;
  markFailed(runId: string, errorMessage: string): Promise<void>;
}
