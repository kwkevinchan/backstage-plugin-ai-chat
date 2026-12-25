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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type { AiChatRunItemsReader } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Knex } from 'knex';
import type { MemoryStore } from '../store/MemoryStore';
import {
  ExtractionFormatError,
  partitionRunItemsForExtraction,
  type MemoryExtractor,
} from './MemoryExtractor';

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

/**
 * In-memory {@link MemoryExtractionQueue} for unit tests.
 *
 * @public
 */
export class InMemoryExtractionQueue implements MemoryExtractionQueue {
  private readonly items = new Map<
    string,
    ExtractionQueueItem & { processedAt?: Date; lastError?: string }
  >();

  async enqueue(item: {
    runId: string;
    sessionId: string;
    userRef: string;
  }): Promise<void> {
    if (this.items.has(item.runId)) return;
    this.items.set(item.runId, {
      ...item,
      enqueuedAt: new Date(),
      attempts: 0,
    });
  }

  async listPending(limit: number = 20): Promise<ExtractionQueueItem[]> {
    return Array.from(this.items.values())
      .filter(i => !i.processedAt && i.attempts < 3)
      .sort((a, b) => a.enqueuedAt.getTime() - b.enqueuedAt.getTime())
      .slice(0, limit);
  }

  async markProcessed(runId: string): Promise<void> {
    const entry = this.items.get(runId);
    if (entry) entry.processedAt = new Date();
  }

  async markFailed(runId: string, errorMessage: string): Promise<void> {
    const entry = this.items.get(runId);
    if (entry) {
      entry.attempts += 1;
      entry.lastError = errorMessage;
    }
  }
}

const QUEUE_TABLE = 'ai_chat_memory_extraction_queue';

/**
 * PostgreSQL-backed {@link MemoryExtractionQueue}.
 *
 * @public
 */
export class PgExtractionQueue implements MemoryExtractionQueue {
  constructor(private readonly db: Knex) {}

  async enqueue(item: {
    runId: string;
    sessionId: string;
    userRef: string;
  }): Promise<void> {
    await this.db(QUEUE_TABLE)
      .insert({
        run_id: item.runId,
        session_id: item.sessionId,
        user_ref: item.userRef,
        enqueued_at: new Date(),
        attempts: 0,
      })
      .onConflict('run_id')
      .ignore();
  }

  async listPending(limit: number = 20): Promise<ExtractionQueueItem[]> {
    const rows = await this.db(QUEUE_TABLE)
      .whereNull('processed_at')
      .andWhere('attempts', '<', 3)
      .orderBy('enqueued_at', 'asc')
      .limit(limit)
      .select<
        {
          run_id: string;
          session_id: string;
          user_ref: string;
          enqueued_at: Date | string;
          attempts: number;
        }[]
      >('run_id', 'session_id', 'user_ref', 'enqueued_at', 'attempts');

    return rows.map(r => ({
      runId: r.run_id,
      sessionId: r.session_id,
      userRef: r.user_ref,
      enqueuedAt: new Date(r.enqueued_at),
      attempts: Number(r.attempts ?? 0),
    }));
  }

  async markProcessed(runId: string): Promise<void> {
    await this.db(QUEUE_TABLE)
      .where('run_id', runId)
      .update({ processed_at: new Date() });
  }

  async markFailed(runId: string, errorMessage: string): Promise<void> {
    await this.db(QUEUE_TABLE)
      .where('run_id', runId)
      .update({
        attempts: this.db.raw('attempts + 1'),
        last_error: errorMessage.slice(0, 1000),
      });
  }

  async purgeProcessed(olderThanDays: number = 7): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
    return this.db(QUEUE_TABLE)
      .whereNotNull('processed_at')
      .andWhere('processed_at', '<', cutoff)
      .delete();
  }
}

/**
 * Dependencies for {@link MemoryExtractionWorker}.
 *
 * @public
 */
export interface MemoryExtractionWorkerDeps {
  queue: MemoryExtractionQueue;
  store: MemoryStore;
  runItemsReader: AiChatRunItemsReader;
  extractor: MemoryExtractor;
  logger: Pick<LoggerService, 'warn' | 'debug'>;
}

/**
 * Drains queued runs in the background, reads Session Items via the read-only
 * `AiChatRunItemsReader` port, extracts candidate memories with source
 * trust-boundary enforcement, and persists them into {@link MemoryStore}.
 *
 * @public
 */
export class MemoryExtractionWorker {
  constructor(private readonly deps: MemoryExtractionWorkerDeps) {}

  async processOnce(
    batchSize: number = 20,
    signal?: AbortSignal,
  ): Promise<{
    processed: number;
    stored: number;
    failed: number;
  }> {
    const pending = await this.deps.queue.listPending(batchSize);
    let processed = 0;
    let stored = 0;
    let failed = 0;

    for (const entry of pending) {
      if (signal?.aborted) break;
      try {
        const runItems = await this.deps.runItemsReader.readRunItems({
          runId: entry.runId,
          userRef: entry.userRef,
        });
        if (!runItems) {
          await this.deps.queue.markProcessed(entry.runId);
          processed += 1;
          continue;
        }

        const partitioned = partitionRunItemsForExtraction(runItems.items);
        const candidates = await this.deps.extractor.extract(partitioned);

        for (const candidate of candidates) {
          const res = await this.deps.store.upsert(entry.userRef, {
            content: candidate.content,
            source: candidate.source,
            sourceSessionId: entry.sessionId,
            sourceRunId: entry.runId,
          });
          if (res.status === 'stored') {
            stored += 1;
          } else {
            this.deps.logger.warn(
              `Skipped storing memory for ${entry.userRef}: ${res.reason}`,
            );
          }
        }

        await this.deps.queue.markProcessed(entry.runId);
        processed += 1;
      } catch (err) {
        if (err instanceof ExtractionFormatError) {
          this.deps.logger.warn(
            `Background memory extraction skipped for run ${entry.runId}: ${err.reason}`,
          );
          await this.deps.queue.markProcessed(entry.runId);
          processed += 1;
          continue;
        }
        failed += 1;
        this.deps.logger.warn(
          `Background memory extraction failed for run ${entry.runId}: ${String(
            err,
          )}`,
        );
        await this.deps.queue.markFailed(entry.runId, String(err));
      }
    }

    return { processed, stored, failed };
  }
}
