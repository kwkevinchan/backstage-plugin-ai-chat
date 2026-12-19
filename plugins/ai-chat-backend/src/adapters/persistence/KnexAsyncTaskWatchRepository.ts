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

import type { AsyncTaskTerminalStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Knex } from 'knex';
import type {
  AsyncTaskWatch,
  AsyncTaskWatchRepository,
} from '../../application/ports';

const TABLE = 'async_task_watches';

type WatchRow = {
  session_id: string;
  task_id: string;
  source_id: string;
  owner_ref: string;
  ids_json: string;
  dispatched_at: string;
  last_checked_at: string | null;
  next_check_at: string;
  consecutive_failures: number;
  terminal_status: string | null;
  notified_at: string | null;
  summarized_at: string | null;
};

function parseIds(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function toWatch(row: WatchRow): AsyncTaskWatch {
  return {
    sessionId: row.session_id,
    taskId: row.task_id,
    sourceId: row.source_id,
    ownerRef: row.owner_ref,
    ids: parseIds(row.ids_json),
    dispatchedAt: row.dispatched_at,
    ...(row.last_checked_at !== null && { lastCheckedAt: row.last_checked_at }),
    nextCheckAt: row.next_check_at,
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    ...(row.terminal_status !== null && {
      terminalStatus: row.terminal_status as AsyncTaskTerminalStatus,
    }),
    ...(row.notified_at !== null && { notifiedAt: row.notified_at }),
    ...(row.summarized_at !== null && { summarizedAt: row.summarized_at }),
  };
}

/** Knex-backed repository for `async_task_watches` (SQLite and PostgreSQL). */
export class KnexAsyncTaskWatchRepository implements AsyncTaskWatchRepository {
  constructor(private readonly db: Knex) {}

  async recordDispatch(input: {
    sessionId: string;
    taskId: string;
    sourceId: string;
    ownerRef: string;
    ids: Record<string, string>;
    dispatchedAt: string;
    nextCheckAt: string;
  }): Promise<void> {
    await this.db<WatchRow>(TABLE)
      .insert({
        session_id: input.sessionId,
        task_id: input.taskId,
        source_id: input.sourceId,
        owner_ref: input.ownerRef,
        ids_json: JSON.stringify(input.ids),
        dispatched_at: input.dispatchedAt,
        last_checked_at: null,
        next_check_at: input.nextCheckAt,
        consecutive_failures: 0,
        terminal_status: null,
        notified_at: null,
        summarized_at: null,
      })
      .onConflict(['session_id', 'task_id'])
      .merge({
        source_id: input.sourceId,
        owner_ref: input.ownerRef,
        ids_json: JSON.stringify(input.ids),
        dispatched_at: input.dispatchedAt,
        last_checked_at: null,
        next_check_at: input.nextCheckAt,
        consecutive_failures: 0,
        terminal_status: null,
        notified_at: null,
        summarized_at: null,
      });
  }

  async listDue(input: {
    now: string;
    limit: number;
  }): Promise<AsyncTaskWatch[]> {
    if (input.limit <= 0) return [];
    const rows = await this.db<WatchRow>(TABLE)
      .whereNull('notified_at')
      .andWhere('next_check_at', '<=', input.now)
      .orderBy('next_check_at', 'asc')
      .limit(input.limit);
    return rows.map(toWatch);
  }

  async scheduleNextCheck(input: {
    sessionId: string;
    taskId: string;
    dispatchedAt: string;
    checkedAt: string;
    nextCheckAt: string;
    ids?: Record<string, string>;
    consecutiveFailures?: number;
  }): Promise<void> {
    await this.db<WatchRow>(TABLE)
      .where({
        session_id: input.sessionId,
        task_id: input.taskId,
        dispatched_at: input.dispatchedAt,
      })
      .whereNull('notified_at')
      .update({
        last_checked_at: input.checkedAt,
        next_check_at: input.nextCheckAt,
        ...(input.ids !== undefined && { ids_json: JSON.stringify(input.ids) }),
        ...(input.consecutiveFailures !== undefined && {
          consecutive_failures: input.consecutiveFailures,
        }),
      });
  }

  async claimNotification(input: {
    sessionId: string;
    taskId: string;
    dispatchedAt: string;
    status: AsyncTaskTerminalStatus;
    notifiedAt: string;
  }): Promise<boolean> {
    const updated = await this.db<WatchRow>(TABLE)
      .where({
        session_id: input.sessionId,
        task_id: input.taskId,
        dispatched_at: input.dispatchedAt,
      })
      .whereNull('notified_at')
      .update({
        terminal_status: input.status,
        notified_at: input.notifiedAt,
        last_checked_at: input.notifiedAt,
        consecutive_failures: 0,
      });
    return updated > 0;
  }

  async delete(
    sessionId: string,
    taskId: string,
    dispatchedAt: string,
  ): Promise<void> {
    await this.db<WatchRow>(TABLE)
      .where({
        session_id: sessionId,
        task_id: taskId,
        dispatched_at: dispatchedAt,
      })
      .delete();
  }

  async deleteExpired(cutoffIso: string): Promise<number> {
    return this.db<WatchRow>(TABLE)
      .whereNull('notified_at')
      .andWhere('dispatched_at', '<', cutoffIso)
      .delete();
  }

  async deleteAll(): Promise<number> {
    return this.db<WatchRow>(TABLE).delete();
  }
}
