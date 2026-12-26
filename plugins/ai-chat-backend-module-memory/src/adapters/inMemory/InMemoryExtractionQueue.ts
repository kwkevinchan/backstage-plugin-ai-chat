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
  ExtractionQueueItem,
  MemoryExtractionQueue,
} from '../../application/ports';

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
