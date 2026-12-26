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
  isAsyncTaskStatus,
  publicAsyncTask,
  type AsyncTaskSnapshot,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Item } from '@kwkevinchan/ai-chat-harness';

/** Prefix of a note that records one task update. The rest is one JSON object. */
export const ASYNC_TASK_NOTE_PREFIX = 'ai-chat.async-task ';

/** The compact task update stored as a note. The summary is bounded plain text. */
export type AsyncTaskNote = {
  v: 1;
  sourceId: string;
  taskId: string;
  status: AsyncTaskStatus;
  summary?: string;
  error?: string;
  awaited?: string;
  detailUrl?: string;
  /** ISO 8601. */
  at: string;
};

export function encodeAsyncTaskNote(note: AsyncTaskNote): string {
  return `${ASYNC_TASK_NOTE_PREFIX}${JSON.stringify(note)}`;
}

export function decodeAsyncTaskNote(text: string): AsyncTaskNote | undefined {
  if (!text.startsWith(ASYNC_TASK_NOTE_PREFIX)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(ASYNC_TASK_NOTE_PREFIX.length));
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record.v !== 1) return undefined;
  if (
    typeof record.sourceId !== 'string' ||
    typeof record.taskId !== 'string'
  ) {
    return undefined;
  }
  if (!isAsyncTaskStatus(record.status) || typeof record.at !== 'string') {
    return undefined;
  }
  return {
    v: 1,
    sourceId: record.sourceId,
    taskId: record.taskId,
    status: record.status,
    ...(typeof record.summary === 'string' ? { summary: record.summary } : {}),
    ...(typeof record.error === 'string' ? { error: record.error } : {}),
    ...(typeof record.awaited === 'string' ? { awaited: record.awaited } : {}),
    ...(typeof record.detailUrl === 'string' && record.detailUrl.length > 0
      ? { detailUrl: record.detailUrl }
      : {}),
    at: record.at,
  };
}

export function noteFromSnapshot(
  snapshot: AsyncTaskSnapshot,
  at: string,
): AsyncTaskNote {
  return {
    v: 1,
    sourceId: snapshot.sourceId,
    taskId: snapshot.taskId,
    status: snapshot.status,
    ...(snapshot.summary ? { summary: snapshot.summary } : {}),
    ...(snapshot.error ? { error: snapshot.error } : {}),
    ...(snapshot.status === 'input-required' && snapshot.awaited
      ? { awaited: snapshot.awaited }
      : {}),
    ...(snapshot.detailUrl ? { detailUrl: snapshot.detailUrl } : {}),
    at,
  };
}

/** True when a new note would say the same thing as the previous one. */
export function sameTaskNote(
  left: Pick<
    AsyncTaskNote,
    'status' | 'summary' | 'error' | 'awaited' | 'detailUrl'
  >,
  right: Pick<
    AsyncTaskNote,
    'status' | 'summary' | 'error' | 'awaited' | 'detailUrl'
  >,
): boolean {
  return (
    left.status === right.status &&
    left.summary === right.summary &&
    left.error === right.error &&
    left.awaited === right.awaited &&
    left.detailUrl === right.detailUrl
  );
}

export function applyAsyncTaskNote(
  snapshot: AsyncTaskSnapshot,
  note: AsyncTaskNote,
): AsyncTaskSnapshot {
  const {
    awaited: _previousAwaited,
    error: _previousError,
    ...base
  } = snapshot;
  return publicAsyncTask({
    ...base,
    status: note.status,
    updatedAt: note.at,
    ...(note.summary ? { summary: note.summary } : {}),
    ...(note.error ? { error: note.error } : {}),
    ...(note.status === 'input-required' && note.awaited
      ? { awaited: note.awaited }
      : {}),
    ...(note.detailUrl ? { detailUrl: note.detailUrl } : {}),
  });
}

/**
 * The latest dispatch result for `taskId`, with the latest matching note
 * written after that dispatch (`noteSeq > snapshotSeq` and matching `sourceId`)
 * applied. Undefined when this session never dispatched that task.
 */
export function latestAsyncTask(
  items: readonly Item[],
  taskId: string,
  options?: { sourceId?: string },
): AsyncTaskSnapshot | undefined {
  let snapshot: AsyncTaskSnapshot | undefined;
  let snapshotSeq = -1;
  for (const item of items) {
    if (
      item.kind === 'tool_result' &&
      isAsyncTaskSnapshot(item.output) &&
      item.output.taskId === taskId &&
      (options?.sourceId === undefined ||
        item.output.sourceId === options.sourceId) &&
      item.seq >= snapshotSeq
    ) {
      snapshot = item.output;
      snapshotSeq = item.seq;
    }
  }
  if (!snapshot) return undefined;

  let note: AsyncTaskNote | undefined;
  let noteSeq = -1;
  for (const item of items) {
    if (
      item.kind !== 'note' ||
      item.seq <= snapshotSeq ||
      item.seq <= noteSeq
    ) {
      continue;
    }
    const decoded = decodeAsyncTaskNote(item.text);
    if (
      decoded &&
      decoded.taskId === snapshot.taskId &&
      decoded.sourceId === snapshot.sourceId
    ) {
      note = decoded;
      noteSeq = item.seq;
    }
  }
  return note ? applyAsyncTaskNote(snapshot, note) : snapshot;
}
