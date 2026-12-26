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

import type { AiChatRunItemsReader } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { LoggerService } from '@backstage/backend-plugin-api';
import { partitionRunItemsForExtraction } from '../../domain/trustBoundary';
import type {
  MemoryExtractionQueue,
  MemoryExtractor,
  MemoryStore,
} from '../ports';
import { ExtractionFormatError } from './parseModelJson';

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
        const candidates = await this.deps.extractor.extract(
          partitioned,
          signal ? { signal } : undefined,
        );

        for (const candidate of candidates) {
          if (signal?.aborted) break;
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
        if (signal?.aborted) break;

        await this.deps.queue.markProcessed(entry.runId);
        processed += 1;
      } catch (err) {
        if (signal?.aborted) break;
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
