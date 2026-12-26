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

import type { Knex } from 'knex';
import type {
  ExtractionQueueItem,
  MemoryExtractionQueue,
} from '../../application/ports';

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
      .where(qb => {
        qb.where(processed => {
          processed
            .whereNotNull('processed_at')
            .andWhere('processed_at', '<', cutoff);
        }).orWhere(dead => {
          dead
            .whereNull('processed_at')
            .andWhere('attempts', '>=', 3)
            .andWhere('enqueued_at', '<', cutoff);
        });
      })
      .delete();
  }
}
