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
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  isAsyncTaskStatus,
  isHttpUrl,
  stripStackTrace,
  type AsyncTaskArtifact,
  type AsyncTaskProgress,
  type AsyncTaskSnapshot,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { readPointer } from '../../domain/jsonPointer';

const RUNNING_NAMES = new Set(['Running', 'working', 'submitted']);

export type MappedStatus = {
  snapshot: AsyncTaskSnapshot;
  /** Set once when the action reports ContinuedAsNew and a new run id. */
  followRunId?: string;
};

/** The snapshot a dispatch returns at once. Status defaults to `working`. */
export function mapStartOutput(args: {
  output: unknown;
  source: AsyncTaskSourceConfig;
  sessionId: string;
  now: string;
}): { ok: true; snapshot: AsyncTaskSnapshot } | { ok: false; message: string } {
  const taskId = textAt(args.output, args.source.startOutput.taskId, 256);
  if (!taskId) {
    return {
      ok: false,
      message:
        'The action did not return a task id, so the task was not dispatched.',
    };
  }
  const ids = idsFrom(args.output, args.source.startOutput.ids);
  const workflowId = ids.workflowId;
  const runId = ids.runId;
  const namespace = ids.namespace;
  const detailUrl = httpAt(args.output, args.source.startOutput.detailUrl);
  const snapshot: AsyncTaskSnapshot = {
    version: ASYNC_TASK_CONTRACT_VERSION,
    kind: ASYNC_TASK_KIND,
    sourceId: args.source.id,
    sessionId: args.sessionId,
    taskId,
    status: 'working',
    ...(Object.keys(ids).length > 0 ? { ids } : {}),
    ...(workflowId ? { workflowId } : {}),
    ...(runId ? { runId } : {}),
    ...(namespace ? { namespace } : {}),
    ...(detailUrl ? { detailUrl } : {}),
    createdAt: args.now,
    updatedAt: args.now,
  };
  return { ok: true, snapshot };
}

/**
 * Applies one status-action output to the snapshot. A raw status of
 * ContinuedAsNew (any configured name that maps to `working`, other than
 * Running) with `continuedAsNewRunId` asks for one follow-up read.
 */
export function mapStatusOutput(args: {
  current: AsyncTaskSnapshot;
  output: unknown;
  source: AsyncTaskSourceConfig;
  now: string;
}): MappedStatus {
  const paths = args.source.statusOutput;
  const rawStatus = textAt(args.output, paths.status, 64);
  const awaited = textAt(args.output, paths.awaited, 200);
  const inputRequired = truthy(readAt(args.output, paths.inputRequired));
  const status = mappedStatus(
    rawStatus,
    args.source.statusMap,
    inputRequired || Boolean(awaited),
  );
  const summary =
    textAt(args.output, paths.summary, args.source.refresh.maxSummaryChars) ??
    textAt(
      args.output,
      paths.progressCurrent,
      args.source.refresh.maxSummaryChars,
    );
  const errorText = textAt(args.output, paths.error, 2000);
  const error = errorText ? stripStackTrace(errorText) : undefined;
  const detailUrl =
    httpAt(args.output, paths.detailUrl) ?? args.current.detailUrl;
  const progress = progressOf(args.output, paths, summary);
  const artifacts = artifactsOf(readAt(args.output, paths.artifacts));
  const continued = textAt(args.output, paths.continuedAsNewRunId, 256);
  const follow =
    continued &&
    rawStatus !== undefined &&
    !RUNNING_NAMES.has(rawStatus) &&
    args.source.statusMap[rawStatus] === 'working'
      ? continued
      : undefined;
  const ids = { ...args.current.ids };
  if (follow) ids.runId = follow;
  const {
    awaited: _previousAwaited,
    error: _previousError,
    progress: _previousProgress,
    reauthRequired: previousReauth,
    ...base
  } = args.current;
  const reauthRequired = args.source.reauthPointer
    ? truthy(readAt(args.output, args.source.reauthPointer))
    : previousReauth === true;
  const snapshot: AsyncTaskSnapshot = {
    ...base,
    status,
    updatedAt: args.now,
    ...(Object.keys(ids).length > 0 ? { ids } : {}),
    ...(ids.workflowId ? { workflowId: ids.workflowId } : {}),
    ...(ids.runId ? { runId: ids.runId } : {}),
    ...(ids.namespace ? { namespace: ids.namespace } : {}),
    ...(detailUrl ? { detailUrl } : {}),
    ...(summary ? { summary } : {}),
    ...(error ? { error } : {}),
    ...(status === 'input-required' && awaited ? { awaited } : {}),
    ...(progress ? { progress } : {}),
    ...(artifacts ? { artifacts } : {}),
    ...(reauthRequired ? { reauthRequired: true } : {}),
  };
  return { snapshot, ...(follow ? { followRunId: follow } : {}) };
}

/** The input of the status action, taken from the snapshot by the configured pointers. */
export function statusInputOf(
  snapshot: AsyncTaskSnapshot,
  source: AsyncTaskSourceConfig,
): Record<string, string | number | boolean> {
  const input: Record<string, string | number | boolean> = {};
  for (const [key, pointer] of Object.entries(source.statusInput)) {
    const value = readPointer(snapshot, pointer);
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      input[key] = value;
    }
  }
  return input;
}

function mappedStatus(
  raw: string | undefined,
  table: Readonly<Record<string, AsyncTaskStatus>>,
  waiting: boolean,
): AsyncTaskStatus {
  let status: AsyncTaskStatus = 'working';
  if (raw && table[raw]) status = table[raw];
  else if (raw && isAsyncTaskStatus(raw)) status = raw;
  else if (raw) status = 'unknown';
  if (status === 'input-required') return status;
  if (
    waiting &&
    (status === 'working' || status === 'submitted' || status === 'unknown')
  ) {
    return 'input-required';
  }
  return status;
}

function progressOf(
  output: unknown,
  paths: AsyncTaskSourceConfig['statusOutput'],
  summary: string | undefined,
): AsyncTaskProgress | undefined {
  const progress: AsyncTaskProgress = {};
  const completed = numberAt(output, paths.progressCompleted);
  const total = numberAt(output, paths.progressTotal);
  const percent = numberAt(output, paths.progressPercent);
  const current = textAt(output, paths.progressCurrent, 200);
  if (completed !== undefined) progress.completed = completed;
  if (total !== undefined) progress.total = total;
  if (percent !== undefined)
    progress.percent = Math.max(0, Math.min(100, percent));
  if (current && current !== summary) progress.current = current;
  else if (current && !summary) progress.current = current;
  return Object.keys(progress).length > 0 ? progress : undefined;
}

function artifactsOf(value: unknown): AsyncTaskArtifact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const artifacts: AsyncTaskArtifact[] = [];
  for (const item of value) {
    if (artifacts.length >= 20) break;
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name !== 'string' || record.name.trim().length === 0) {
      continue;
    }
    const artifact: AsyncTaskArtifact = {
      name: record.name.trim().slice(0, 200),
    };
    if (typeof record.description === 'string' && record.description.trim()) {
      artifact.description = record.description.trim().slice(0, 500);
    }
    if (typeof record.url === 'string' && isHttpUrl(record.url)) {
      artifact.url = record.url;
    }
    if (typeof record.mimeType === 'string' && record.mimeType.trim()) {
      artifact.mimeType = record.mimeType.trim().slice(0, 100);
    }
    artifacts.push(artifact);
  }
  return artifacts.length > 0 ? artifacts : undefined;
}

function readAt(value: unknown, pointer: string | undefined): unknown {
  if (!pointer) return undefined;
  return readPointer(value, pointer);
}

function textAt(
  value: unknown,
  pointer: string | undefined,
  max: number,
): string | undefined {
  const read = readAt(value, pointer);
  if (typeof read !== 'string' && typeof read !== 'number') return undefined;
  const text = String(read).trim();
  if (!text) return undefined;
  return text.slice(0, max);
}

function httpAt(
  value: unknown,
  pointer: string | undefined,
): string | undefined {
  const text = textAt(value, pointer, 2000);
  return text && isHttpUrl(text) ? text : undefined;
}

function numberAt(
  value: unknown,
  pointer: string | undefined,
): number | undefined {
  const read = readAt(value, pointer);
  return typeof read === 'number' && Number.isFinite(read) ? read : undefined;
}

function truthy(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') {
    const text = value.trim();
    return text.length > 0 && text !== 'false';
  }
  return false;
}

function idsFrom(
  output: unknown,
  ids: AsyncTaskSourceConfig['startOutput']['ids'],
): NonNullable<AsyncTaskSnapshot['ids']> {
  const result: NonNullable<AsyncTaskSnapshot['ids']> = {};
  const workflowId = textAt(output, ids.workflowId, 256);
  const runId = textAt(output, ids.runId, 256);
  const namespace = textAt(output, ids.namespace, 256);
  if (workflowId) result.workflowId = workflowId;
  if (runId) result.runId = runId;
  if (namespace) result.namespace = namespace;
  return result;
}
