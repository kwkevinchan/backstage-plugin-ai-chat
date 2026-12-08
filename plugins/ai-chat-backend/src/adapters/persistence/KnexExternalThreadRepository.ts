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
  ExternalThread,
  ExternalThreadRepository,
} from '../../application/ports';

type ExternalThreadRow = {
  session_id: string;
  runtime_id: string;
  external_conversation_id: string | null;
  external_task_id: string | null;
  awaiting_input: boolean | number;
  state_json: string | null;
  updated_at: string;
};

const TABLE = 'ai_chat_external_threads';

/** Knex implementation of {@link ExternalThreadRepository} for PostgreSQL and SQLite. */
export class KnexExternalThreadRepository implements ExternalThreadRepository {
  constructor(private readonly db: Knex) {}

  async get(sessionId: string): Promise<ExternalThread | undefined> {
    const row = await this.db<ExternalThreadRow>(TABLE)
      .where({ session_id: sessionId })
      .first();
    if (!row) return undefined;
    let state: Record<string, unknown> | undefined;
    if (row.state_json) {
      try {
        const parsed = JSON.parse(row.state_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          state = parsed as Record<string, unknown>;
        }
      } catch {
        state = undefined;
      }
    }
    return {
      sessionId: row.session_id,
      runtimeId: row.runtime_id,
      ...(row.external_conversation_id !== null && {
        externalConversationId: row.external_conversation_id,
      }),
      ...(row.external_task_id !== null && {
        externalTaskId: row.external_task_id,
      }),
      awaitingInput: Boolean(row.awaiting_input),
      ...(state !== undefined && { state }),
      updatedAt: row.updated_at,
    };
  }

  async upsert(thread: ExternalThread): Promise<void> {
    const row: ExternalThreadRow = {
      session_id: thread.sessionId,
      runtime_id: thread.runtimeId,
      external_conversation_id: thread.externalConversationId ?? null,
      external_task_id: thread.externalTaskId ?? null,
      awaiting_input: thread.awaitingInput,
      state_json:
        thread.state !== undefined ? JSON.stringify(thread.state) : null,
      updated_at: thread.updatedAt,
    };
    await this.db<ExternalThreadRow>(TABLE)
      .insert(row)
      .onConflict('session_id')
      .merge({
        runtime_id: row.runtime_id,
        external_conversation_id: row.external_conversation_id,
        external_task_id: row.external_task_id,
        awaiting_input: row.awaiting_input,
        state_json: row.state_json,
        updated_at: row.updated_at,
      });
  }
}
