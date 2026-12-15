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

/**
 * A long-running task handed off by the chat, in the shape of an A2A `Task`.
 * The chat does not wait for it. A dispatch tool returns this snapshot at
 * once, and a later read fills in the status, the summary and the artifacts.
 *
 * Every string is untrusted data from an action or from the model.
 *
 * @public
 */
export const ASYNC_TASK_CONTRACT_VERSION = 1;

/**
 * `kind` of {@link AsyncTaskSnapshot}. A tool result with this kind is a task
 * the session handed off.
 *
 * @public
 */
export const ASYNC_TASK_KIND = 'ai-chat.async-task';

/**
 * The states of an A2A task, plus `unknown` when the status action returns a
 * value the configuration does not map.
 *
 * @public
 */
export const ASYNC_TASK_STATUSES = [
  'submitted',
  'working',
  'input-required',
  'completed',
  'failed',
  'canceled',
  'unknown',
] as const;

/** @public */
export type AsyncTaskStatus = (typeof ASYNC_TASK_STATUSES)[number];

/** How long the card waits before the first status read. @public */
export const ASYNC_TASK_POLL_INITIAL_MS = 1000;

/** The longest the card waits between status reads. @public */
export const ASYNC_TASK_POLL_MAX_MS = 20000;

const STATUS_SET: ReadonlySet<string> = new Set(ASYNC_TASK_STATUSES);

/** @public */
export function isTerminalAsyncTaskStatus(status: string): boolean {
  return status === 'completed' || status === 'failed' || status === 'canceled';
}

/**
 * Whether `value` is an absolute `http:` or `https:` URL. Task links and
 * artifact links keep only these.
 *
 * @public
 */
export function isHttpUrl(value: string): boolean {
  if (value.length === 0 || value.length > 2000) return false;
  if (!/^[^\s\p{C}]+$/u.test(value)) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * How far the task has got. `completed` / `total` count steps; `percent` is
 * 0 to 100. `current` is a short label, such as the step that is running.
 *
 * @public
 */
export type AsyncTaskProgress = {
  completed?: number;
  total?: number;
  percent?: number;
  current?: string;
};

/**
 * A file or a page the task produced. `url` is `http:` or `https:` only.
 *
 * @public
 */
export type AsyncTaskArtifact = {
  name: string;
  description?: string;
  url?: string;
  mimeType?: string;
};

/**
 * One task, as the dispatch tool returns it and as
 * GET /sessions/:id/async-tasks/:taskId returns it.
 *
 * `taskId` is the id the status action is called with. For a Temporal
 * workflow that is the workflow id. `ids` keeps the other ids the status
 * action needs (`runId`, `namespace`). `workflowId`, `runId` and `namespace`
 * repeat those values when the mapping sets them, so a caller can read the
 * Temporal ids without opening `ids`.
 *
 * @public
 */
export type AsyncTaskSnapshot = {
  version: typeof ASYNC_TASK_CONTRACT_VERSION;
  kind: typeof ASYNC_TASK_KIND;
  sourceId: string;
  /** The session that dispatched the task. The card polls with this id. */
  sessionId: string;
  taskId: string;
  status: AsyncTaskStatus;
  progress?: AsyncTaskProgress;
  summary?: string;
  artifacts?: AsyncTaskArtifact[];
  detailUrl?: string;
  ids?: {
    workflowId?: string;
    runId?: string;
    namespace?: string;
  };
  workflowId?: string;
  runId?: string;
  namespace?: string;
  /** ISO 8601. When the chat dispatched the task. */
  createdAt?: string;
  /** ISO 8601. When the status was last read. */
  updatedAt?: string;
  /**
   * Who the task is waiting for, when `status` is `input-required`. An entity
   * ref or a short label from the status action.
   */
  awaited?: string;
  /** Why the task failed, without a stack trace. */
  error?: string;
  /**
   * A short note from the chat, for example that the task was dispatched
   * without a user ticket. It is not a secret.
   */
  note?: string;
  /**
   * The status action reported that the task is waiting for the initiator to
   * sign in again. Absent when it did not.
   */
  reauthRequired?: boolean;
  /** The user the dispatch was requested for. An entity ref. */
  requestedBy?: string;
  /** Who started the dispatch: the model in the conversation, or the user. */
  dispatchTrigger?: 'user' | 'model';
};

/** @public */
export function isAsyncTaskStatus(value: unknown): value is AsyncTaskStatus {
  return typeof value === 'string' && STATUS_SET.has(value);
}

/** @public */
export function isAsyncTaskSnapshot(
  value: unknown,
): value is AsyncTaskSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Partial<AsyncTaskSnapshot>;
  return (
    record.version === ASYNC_TASK_CONTRACT_VERSION &&
    record.kind === ASYNC_TASK_KIND &&
    typeof record.sourceId === 'string' &&
    record.sourceId.length > 0 &&
    typeof record.sessionId === 'string' &&
    record.sessionId.length > 0 &&
    typeof record.taskId === 'string' &&
    record.taskId.length > 0 &&
    isAsyncTaskStatus(record.status)
  );
}

/**
 * Drops lines that look like a stack frame (`at name ...`). The first lines
 * that say what failed stay. The result is at most 2000 characters.
 *
 * @public
 */
export function stripStackTrace(text: string): string {
  return text
    .split(/\r?\n/)
    .filter(line => !/^\s*at\s+\S/.test(line))
    .join('\n')
    .trim()
    .slice(0, 2000);
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text.length === 0) return undefined;
  return text.slice(0, max);
}

function copyArtifact(value: unknown): AsyncTaskArtifact | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const name = cleanText(record.name, 200);
  if (!name) return undefined;
  const artifact: AsyncTaskArtifact = { name };
  const description = cleanText(record.description, 500);
  if (description) artifact.description = description;
  if (typeof record.url === 'string' && isHttpUrl(record.url)) {
    artifact.url = record.url;
  }
  const mimeType = cleanText(record.mimeType, 100);
  if (mimeType) artifact.mimeType = mimeType;
  return artifact;
}

/**
 * A copy a screen or a response may show. Unknown fields are dropped. A link
 * that is not `http:` or `https:` is dropped. The error loses stack frames.
 * Nothing is interpreted as HTML.
 *
 * @public
 */
export function publicAsyncTask(value: AsyncTaskSnapshot): AsyncTaskSnapshot {
  const snapshot: AsyncTaskSnapshot = {
    version: ASYNC_TASK_CONTRACT_VERSION,
    kind: ASYNC_TASK_KIND,
    sourceId: value.sourceId.slice(0, 64),
    sessionId: value.sessionId.slice(0, 200),
    taskId: value.taskId.slice(0, 256),
    status: value.status,
  };
  if (value.progress) {
    const progress: AsyncTaskProgress = {};
    if (typeof value.progress.completed === 'number') {
      progress.completed = value.progress.completed;
    }
    if (typeof value.progress.total === 'number') {
      progress.total = value.progress.total;
    }
    if (typeof value.progress.percent === 'number') {
      progress.percent = value.progress.percent;
    }
    const current = cleanText(value.progress.current, 200);
    if (current) progress.current = current;
    if (Object.keys(progress).length > 0) snapshot.progress = progress;
  }
  const summary = cleanText(value.summary, 2000);
  if (summary) snapshot.summary = summary;
  if (Array.isArray(value.artifacts)) {
    const artifacts = value.artifacts
      .slice(0, 20)
      .map(copyArtifact)
      .filter((item): item is AsyncTaskArtifact => item !== undefined);
    if (artifacts.length > 0) snapshot.artifacts = artifacts;
  }
  if (typeof value.detailUrl === 'string' && isHttpUrl(value.detailUrl)) {
    snapshot.detailUrl = value.detailUrl;
  }
  const ids = copyIds(value.ids);
  if (ids) snapshot.ids = ids;
  const workflowId = cleanText(value.workflowId, 256);
  if (workflowId) snapshot.workflowId = workflowId;
  const runId = cleanText(value.runId, 256);
  if (runId) snapshot.runId = runId;
  const namespace = cleanText(value.namespace, 256);
  if (namespace) snapshot.namespace = namespace;
  const createdAt = cleanText(value.createdAt, 40);
  if (createdAt) snapshot.createdAt = createdAt;
  const updatedAt = cleanText(value.updatedAt, 40);
  if (updatedAt) snapshot.updatedAt = updatedAt;
  const awaited = cleanText(value.awaited, 200);
  if (awaited) snapshot.awaited = awaited;
  const error = cleanText(value.error, 2000);
  if (error) {
    const stripped = stripStackTrace(error);
    if (stripped) snapshot.error = stripped;
  }
  const note = cleanText(value.note, 500);
  if (note) snapshot.note = note;
  if (value.reauthRequired === true) snapshot.reauthRequired = true;
  const requestedBy = cleanText(value.requestedBy, 300);
  if (requestedBy) snapshot.requestedBy = requestedBy;
  if (value.dispatchTrigger === 'user' || value.dispatchTrigger === 'model') {
    snapshot.dispatchTrigger = value.dispatchTrigger;
  }
  return snapshot;
}

function copyIds(
  ids: AsyncTaskSnapshot['ids'],
): AsyncTaskSnapshot['ids'] | undefined {
  if (!ids) return undefined;
  const copy: NonNullable<AsyncTaskSnapshot['ids']> = {};
  const workflowId = cleanText(ids.workflowId, 256);
  if (workflowId) copy.workflowId = workflowId;
  const runId = cleanText(ids.runId, 256);
  if (runId) copy.runId = runId;
  const namespace = cleanText(ids.namespace, 256);
  if (namespace) copy.namespace = namespace;
  return Object.keys(copy).length > 0 ? copy : undefined;
}
