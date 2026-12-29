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
  AsyncTaskSnapshot,
  AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Clock } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import type {
  AsyncTaskIndex,
  IndexedAsyncTask,
} from '../../application/ports/AsyncTaskIndex';
import { upsertAsyncTask, type AsyncTaskRow } from './asyncTaskRows';

/** The `AsyncTaskIndex` of the `ai_chat_async_tasks` table. */
export class KnexAsyncTaskIndex implements AsyncTaskIndex {
  constructor(private readonly knex: Knex, private readonly clock: Clock) {}

  async record(input: {
    sessionId: string;
    ownerRef: string;
    snapshot: AsyncTaskSnapshot;
  }): Promise<void> {
    await upsertAsyncTask(this.knex, {
      ...input,
      at: this.clock.now().toISOString(),
      onlyNewer: true,
    });
  }

  async listByOwner(input: {
    ownerRef: string;
    statuses: readonly AsyncTaskStatus[];
    limit: number;
  }): Promise<IndexedAsyncTask[]> {
    if (input.statuses.length === 0) return [];
    const rows = await this.knex<AsyncTaskRow>('ai_chat_async_tasks')
      .where({ owner_ref: input.ownerRef })
      .whereIn('status', input.statuses)
      .orderBy('updated_at', 'desc')
      .limit(input.limit);
    return rows.map(row => ({
      sessionId: row.session_id,
      snapshot: JSON.parse(row.snapshot_json) as AsyncTaskSnapshot,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }
}
