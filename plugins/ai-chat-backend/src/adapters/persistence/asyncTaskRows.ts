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

import {
  isAsyncTaskSnapshot,
  publicAsyncTask,
  type AsyncTaskSnapshot,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Item } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import {
  applyAsyncTaskNote,
  decodeAsyncTaskNote,
  type AsyncTaskNote,
} from '../../application/asyncTasks/asyncTaskNotes';
import type { TaskDispatchCheck } from '../../application/asyncTasks/taskDispatch';

/** A row of `ai_chat_async_tasks`. */
export type AsyncTaskRow = {
  session_id: string;
  source_id: string;
  task_id: string;
  owner_ref: string;
  status: AsyncTaskStatus;
  title: string;
  summary: string | null;
  url: string | null;
  snapshot_json: string;
  created_at: string;
  updated_at: string;
};

const TABLE = 'ai_chat_async_tasks';

/** The longest source and task id the key columns take. */
const MAX_SOURCE_ID = 64;
const MAX_TASK_ID = 256;

function rowOf(input: {
  sessionId: string;
  ownerRef: string;
  snapshot: AsyncTaskSnapshot;
  at: string;
}): AsyncTaskRow {
  const snapshot = publicAsyncTask(input.snapshot);
  return {
    session_id: input.sessionId,
    source_id: snapshot.sourceId,
    task_id: snapshot.taskId,
    owner_ref: input.ownerRef,
    status: snapshot.status,
    title: snapshot.sourceId,
    summary: snapshot.summary ? withoutNul(snapshot.summary) : null,
    url: snapshot.detailUrl ?? null,
    snapshot_json: JSON.stringify(snapshot),
    created_at: withoutNul(snapshot.createdAt ?? input.at),
    updated_at: withoutNul(snapshot.updatedAt ?? input.at),
  };
}

/**
 * PostgreSQL refuses NUL in text, and a refused row would fail the append that
 * writes it. The texts of a task come from an action.
 */
function withoutNul(value: string): string {
  return value.split('\0').join('');
}

/** A task whose ids do not fit the key is not indexed. */
function fitsKey(snapshot: { sourceId: string; taskId: string }): boolean {
  return (
    snapshot.sourceId.length <= MAX_SOURCE_ID &&
    snapshot.taskId.length <= MAX_TASK_ID &&
    !snapshot.sourceId.includes('\0') &&
    !snapshot.taskId.includes('\0')
  );
}

/**
 * Inserts the row, or replaces the stored one. With `onlyNewer`, a stored row
 * that changed later than the snapshot is kept.
 */
export async function upsertAsyncTask(
  db: Knex,
  input: {
    sessionId: string;
    ownerRef: string;
    snapshot: AsyncTaskSnapshot;
    at: string;
    onlyNewer: boolean;
  },
): Promise<void> {
  if (!fitsKey(input.snapshot)) return;
  const row = rowOf(input);
  const { created_at: _createdAt, ...changes } = row;
  const merge = db<AsyncTaskRow>(TABLE)
    .insert(row)
    .onConflict(['session_id', 'source_id', 'task_id'])
    .merge(changes);
  if (input.onlyNewer) {
    merge.where(`${TABLE}.updated_at`, '<=', row.updated_at);
  }
  await merge;
}

async function applyNote(
  db: Knex,
  sessionId: string,
  note: AsyncTaskNote,
): Promise<void> {
  const key = {
    session_id: sessionId,
    source_id: note.sourceId,
    task_id: note.taskId,
  };
  const stored = await db<AsyncTaskRow>(TABLE).where(key).first();
  if (!stored || stored.updated_at > note.at) return;
  const snapshot = applyAsyncTaskNote(
    JSON.parse(stored.snapshot_json) as AsyncTaskSnapshot,
    note,
  );
  await upsertAsyncTask(db, {
    sessionId,
    ownerRef: stored.owner_ref,
    snapshot,
    at: note.at,
    onlyNewer: true,
  });
}

/** The tool of a call, from this append or from the stored log. */
async function toolOfCall(
  trx: Knex.Transaction,
  sessionId: string,
  callId: string,
  items: readonly Item[],
): Promise<string | undefined> {
  for (const item of items) {
    if (item.kind === 'tool_call' && item.callId === callId) return item.toolId;
  }
  const row = await trx<{
    session_id: string;
    dedupe_key: string;
    payload: string;
  }>('items')
    .where({ session_id: sessionId, dedupe_key: `tool_call:${callId}` })
    .first('payload');
  return row && (JSON.parse(row.payload) as { toolId?: string }).toolId;
}

/**
 * Keeps the index up with the items that an append wrote, in the same
 * transaction: a dispatch result adds or replaces the task, a note about a
 * task changes it.
 */
export async function indexAsyncTaskItems(
  trx: Knex.Transaction,
  sessionId: string,
  items: readonly Item[],
  isTaskDispatch: TaskDispatchCheck,
): Promise<void> {
  let ownerRef: string | undefined;
  for (const item of items) {
    if (
      item.kind === 'tool_result' &&
      item.status === 'ok' &&
      isAsyncTaskSnapshot(item.output)
    ) {
      const toolId = await toolOfCall(trx, sessionId, item.callId, items);
      if (!toolId || !isTaskDispatch(toolId, item.output.sourceId)) continue;
      ownerRef ??= (
        await trx<{ id: string; owner_ref: string }>('sessions')
          .where({ id: sessionId })
          .first('owner_ref')
      )?.owner_ref;
      if (ownerRef === undefined) return;
      await upsertAsyncTask(trx, {
        sessionId,
        ownerRef,
        snapshot: item.output,
        at: item.createdAt,
        onlyNewer: false,
      });
    } else if (item.kind === 'note') {
      const note = decodeAsyncTaskNote(item.text);
      if (note) await applyNote(trx, sessionId, note);
    }
  }
}
