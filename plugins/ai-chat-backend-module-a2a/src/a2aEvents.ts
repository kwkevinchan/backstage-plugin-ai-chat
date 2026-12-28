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

import type { ExternalRuntimeEvent } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  TaskState,
  type Artifact,
  type Message,
  type Part,
  type StreamResponse,
  type Task,
} from '@a2a-js/sdk';
import { sanitizeErrorForLog } from './config';

const TERMINAL_STATES = new Set<TaskState>([
  TaskState.TASK_STATE_COMPLETED,
  TaskState.TASK_STATE_FAILED,
  TaskState.TASK_STATE_CANCELED,
  TaskState.TASK_STATE_REJECTED,
]);

const FAILED_STATES = new Set<TaskState>([
  TaskState.TASK_STATE_FAILED,
  TaskState.TASK_STATE_REJECTED,
]);

const AWAITING_INPUT_STATES = new Set<TaskState>([
  TaskState.TASK_STATE_INPUT_REQUIRED,
  TaskState.TASK_STATE_AUTH_REQUIRED,
]);

export const IN_PROGRESS_STATES = new Set<TaskState>([
  TaskState.TASK_STATE_WORKING,
  TaskState.TASK_STATE_SUBMITTED,
]);

/** Per-artifact byte/char cap of the text when merging streaming `append` chunks. */
export const MAX_BUFFERED_ARTIFACT_BYTES = 256 * 1024;
const MAX_RAW_TEXT_BYTES = 256 * 1024;
/** Cap of one binary file; the same as the default image attachment limit. */
export const MAX_BINARY_ARTIFACT_BYTES = 5 * 1024 * 1024;

/**
 * A part in the stream buffer. A binary part keeps its chunks until the
 * artifact is emitted; past the cap it keeps only the number of bytes received.
 */
type BufferedPart = Part & {
  chunks?: Uint8Array[];
  receivedBytes?: number;
};

type BufferedArtifact = {
  artifact: Artifact;
  approxBytes: number;
  truncated: boolean;
};

/** Mutable stream state tracked across `sendMessageStream` and `resubscribeTask`. */
export type A2AStreamState = {
  emittedText: boolean;
  emittedArtifactIds: Set<string>;
  pendingArtifacts: Map<string, BufferedArtifact>;
  lastState?: TaskState;
  lastTaskId?: string;
  lastContextId?: string;
  lastStatusSummary?: string;
  secrets: readonly string[];
  targetId?: string;
  /** Whether this backend can run an OAuth flow for `targetId`. */
  canAuthorize: boolean;
};

export function createA2AStreamState(
  secrets: readonly string[] = [],
  targetId?: string,
  canAuthorize = false,
): A2AStreamState {
  return {
    emittedText: false,
    emittedArtifactIds: new Set<string>(),
    pendingArtifacts: new Map<string, BufferedArtifact>(),
    secrets,
    ...(targetId ? { targetId } : {}),
    canAuthorize,
  };
}

function isTextOrJsonMediaType(mediaType: string | undefined): boolean {
  if (!mediaType) return false;
  const base = mediaType.split(';')[0].trim().toLowerCase();
  return (
    base.startsWith('text/') ||
    base === 'application/json' ||
    base.endsWith('+json')
  );
}

function partApproxBytes(part: Part): number {
  const content = part.content;
  if (!content) return 0;
  switch (content.$case) {
    case 'text':
      return Buffer.byteLength(content.value, 'utf8');
    case 'raw':
      return content.value.byteLength;
    case 'url':
      return content.value.length;
    case 'data':
      try {
        return Buffer.byteLength(JSON.stringify(content.value), 'utf8');
      } catch {
        return 64;
      }
    default:
      return 0;
  }
}

function isBinaryPart(part: Part): boolean {
  return (
    part.content?.$case === 'raw' && !isTextOrJsonMediaType(part.mediaType)
  );
}

/** Adds one chunk of a binary file, or drops the data once over the cap. */
function addBinaryChunk(target: BufferedPart, chunk: Uint8Array): void {
  target.receivedBytes = (target.receivedBytes ?? 0) + chunk.byteLength;
  if (target.receivedBytes > MAX_BINARY_ARTIFACT_BYTES) {
    target.chunks = [];
  } else {
    target.chunks!.push(chunk);
  }
}

/** Whether `part`, the first of an `append` update, carries on `last`. */
function continuesPart(last: Part, part: Part): boolean {
  return (
    last.content?.$case === 'raw' &&
    part.content?.$case === 'raw' &&
    (last.mediaType || '') === (part.mediaType || '') &&
    (!part.filename || part.filename === last.filename)
  );
}

function mergeArtifactParts(
  existing: BufferedArtifact,
  incoming: Artifact,
  append: boolean,
): void {
  if (incoming.name && !existing.artifact.name) {
    existing.artifact = { ...existing.artifact, name: incoming.name };
  }
  const parts: BufferedPart[] = [...existing.artifact.parts];
  for (const [index, part] of incoming.parts.entries()) {
    const last = parts[parts.length - 1];
    const continuation =
      append && index === 0 && last !== undefined && continuesPart(last, part);

    // Binary files have their own cap, apart from the text of the artifact.
    if (continuation && isBinaryPart(last)) {
      if (part.content?.$case === 'raw') {
        addBinaryChunk(last, part.content.value);
      }
      continue;
    }
    if (part.content?.$case === 'raw' && isBinaryPart(part)) {
      const buffered: BufferedPart = { ...part, chunks: [] };
      addBinaryChunk(buffered, part.content.value);
      parts.push(buffered);
      continue;
    }

    if (existing.truncated) continue;
    const size = partApproxBytes(part);
    const remaining = MAX_BUFFERED_ARTIFACT_BYTES - existing.approxBytes;
    if (remaining <= 0) {
      existing.truncated = true;
      continue;
    }

    if (
      part.content?.$case === 'text' &&
      last?.content?.$case === 'text' &&
      (last.mediaType || '') === (part.mediaType || '')
    ) {
      if (size <= remaining) {
        parts[parts.length - 1] = {
          ...last,
          content: {
            $case: 'text',
            value: last.content.value + part.content.value,
          },
        };
        existing.approxBytes += size;
      } else {
        const clipped = Buffer.from(part.content.value, 'utf8')
          .subarray(0, remaining)
          .toString('utf8');
        parts[parts.length - 1] = {
          ...last,
          content: {
            $case: 'text',
            value: `${last.content.value}${clipped}`,
          },
        };
        existing.approxBytes = MAX_BUFFERED_ARTIFACT_BYTES;
        existing.truncated = true;
      }
      continue;
    }

    // A text or JSON file that arrives in chunks.
    if (
      continuation &&
      last.content?.$case === 'raw' &&
      part.content?.$case === 'raw'
    ) {
      const slice =
        size <= remaining
          ? part.content.value
          : part.content.value.subarray(0, remaining);
      const merged = Buffer.concat([last.content.value, slice]);
      parts[parts.length - 1] = {
        ...last,
        content: { $case: 'raw', value: merged },
      };
      existing.approxBytes += slice.byteLength;
      if (size > remaining) existing.truncated = true;
      continue;
    }

    if (size <= remaining) {
      parts.push(part);
      existing.approxBytes += size;
    } else if (part.content?.$case === 'text') {
      const clipped = Buffer.from(part.content.value, 'utf8')
        .subarray(0, remaining)
        .toString('utf8');
      parts.push({ ...part, content: { $case: 'text', value: clipped } });
      existing.approxBytes = MAX_BUFFERED_ARTIFACT_BYTES;
      existing.truncated = true;
    } else {
      existing.truncated = true;
    }
  }
  existing.artifact = { ...existing.artifact, parts };
}

/** Maps a data, url, or raw part to an artifact event; `undefined` for text. */
function mapFilePart(
  part: Part,
  name: string | undefined,
): ExternalRuntimeEvent | undefined {
  const content = part.content;
  switch (content?.$case) {
    case 'data':
      return {
        type: 'artifact',
        ...(name ? { name } : {}),
        mimeType: part.mediaType || 'application/json',
        data: content.value,
      };
    case 'url':
      return {
        type: 'artifact',
        ...(name ? { name } : {}),
        ...(part.mediaType ? { mimeType: part.mediaType } : {}),
        data: { url: content.value },
      };
    case 'raw': {
      const mediaType = part.mediaType || 'application/octet-stream';
      if (isTextOrJsonMediaType(part.mediaType)) {
        const slice =
          content.value.byteLength > MAX_RAW_TEXT_BYTES
            ? content.value.subarray(0, MAX_RAW_TEXT_BYTES)
            : content.value;
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(
          slice,
        );
        return {
          type: 'artifact',
          ...(name ? { name } : {}),
          mimeType: mediaType,
          data: decoded,
        };
      }
      const { chunks, receivedBytes } = part as BufferedPart;
      const size = receivedBytes ?? content.value.byteLength;
      const omitted = size > MAX_BINARY_ARTIFACT_BYTES;
      return {
        type: 'artifact',
        ...(name ? { name } : {}),
        mimeType: mediaType,
        data: {
          ...(omitted && {
            omitted: true,
            reason: 'exceeds_size_limit',
            maxBytes: MAX_BINARY_ARTIFACT_BYTES,
          }),
          bytes: size,
          mediaType,
          ...(part.filename ? { filename: part.filename } : {}),
        },
        ...(size > 0 && !omitted
          ? {
              bytes: new Uint8Array(
                chunks ? Buffer.concat(chunks) : content.value,
              ),
            }
          : {}),
      };
    }
    default:
      return undefined;
  }
}

/** Extracts plain text from a message's text parts. */
export function extractMessageText(message: Message | undefined): string {
  if (!message) return '';
  const chunks: string[] = [];
  for (const part of message.parts) {
    if (part.content?.$case === 'text' && part.content.value.length > 0) {
      chunks.push(part.content.value);
    }
  }
  return chunks.join('\n').trim();
}

/** The parts of a message: text becomes a delta of the answer. */
function extractPartEvents(parts: readonly Part[]): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  for (const part of parts) {
    if (part.content?.$case === 'text') {
      if (part.content.value.length > 0) {
        events.push({ type: 'text.delta', text: part.content.value });
      }
      continue;
    }
    const event = mapFilePart(part, part.filename);
    if (event) events.push(event);
  }
  return events;
}

/** The parts of an artifact: text stays an artifact. */
function extractArtifactEvents(artifact: Artifact): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  const name = artifact.name || artifact.artifactId || undefined;
  for (const part of artifact.parts) {
    if (part.content?.$case === 'text') {
      if (part.content.value.length > 0) {
        events.push({
          type: 'artifact',
          ...(name ? { name } : {}),
          mimeType: part.mediaType || 'text/plain',
          data: part.content.value,
        });
      }
      continue;
    }
    const event = mapFilePart(part, name);
    if (event) events.push(event);
  }
  return events;
}

/** Flushes all buffered streaming artifacts (for example at stream end). */
export function flushPendingArtifacts(
  streamState: A2AStreamState,
): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  for (const [artifactId, buffered] of streamState.pendingArtifacts.entries()) {
    streamState.emittedArtifactIds.add(artifactId);
    events.push(...extractArtifactEvents(buffered.artifact));
  }
  streamState.pendingArtifacts.clear();
  return events;
}

/** Maps a direct message, which is an answer without a task. */
export function mapMessage(message: Message): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  if (message.contextId || message.taskId) {
    events.push({
      type: 'thread.state',
      ...(message.contextId
        ? { externalConversationId: message.contextId }
        : {}),
      externalTaskId: '',
      awaitingInput: false,
    });
  }
  events.push(...extractPartEvents(message.parts));
  return events;
}

function buildFailureEvent(
  state: TaskState,
  message: Message | undefined,
  secrets: readonly string[],
): ExternalRuntimeEvent {
  const rawReason = extractMessageText(message);
  const safeReason = rawReason
    ? sanitizeErrorForLog(rawReason, secrets)
    : `A2A remote task ended in state ${state}`;
  return { type: 'error', message: safeReason };
}

/**
 * Maps the state, the message, and the artifacts of a task. Emits a sanitized
 * `{ type: 'error' }` event for `FAILED`/`REJECTED` instead of throwing before
 * yielding so remote failure reasons are preserved.
 */
export function mapTaskSnapshot(
  task: Task,
  alreadyEmittedText: boolean,
  emittedArtifactIds: Set<string>,
  secrets: readonly string[] = [],
  targetId?: string,
  canAuthorize = false,
): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  const state = task.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
  const awaitingInput = AWAITING_INPUT_STATES.has(state);
  const isTerminal = TERMINAL_STATES.has(state);

  events.push({
    type: 'thread.state',
    ...(task.contextId ? { externalConversationId: task.contextId } : {}),
    externalTaskId: isTerminal ? '' : task.id,
    awaitingInput,
  });

  if (FAILED_STATES.has(state)) {
    for (const artifact of task.artifacts ?? []) {
      if (artifact.artifactId && emittedArtifactIds.has(artifact.artifactId)) {
        continue;
      }
      if (artifact.artifactId) {
        emittedArtifactIds.add(artifact.artifactId);
      }
      events.push(...extractArtifactEvents(artifact));
    }
    events.push(buildFailureEvent(state, task.status?.message, secrets));
    return events;
  }

  let emittedAnyText = alreadyEmittedText;
  if (task.status?.message && !alreadyEmittedText) {
    const partEvents = extractPartEvents(task.status.message.parts);
    if (partEvents.some(e => e.type === 'text.delta')) {
      emittedAnyText = true;
    }
    events.push(...partEvents);
  }

  if (state === TaskState.TASK_STATE_CANCELED && !emittedAnyText) {
    events.push({
      type: 'text.delta',
      text: 'The remote A2A task was canceled.',
    });
  } else if (state === TaskState.TASK_STATE_AUTH_REQUIRED) {
    const remoteMsg = extractMessageText(task.status?.message);
    if (targetId) {
      events.push({
        type: 'auth.required',
        targetId,
        canAuthorize,
        ...(remoteMsg
          ? { message: sanitizeErrorForLog(remoteMsg, secrets) }
          : {
              message:
                'Authentication is required by the remote A2A agent to continue this task.',
            }),
      });
    } else if (!emittedAnyText) {
      events.push({
        type: 'text.delta',
        text: 'Authentication is required by the remote A2A agent to continue this task.',
      });
    }
  }

  for (const artifact of task.artifacts ?? []) {
    if (artifact.artifactId && emittedArtifactIds.has(artifact.artifactId)) {
      continue;
    }
    if (artifact.artifactId) {
      emittedArtifactIds.add(artifact.artifactId);
    }
    events.push(...extractArtifactEvents(artifact));
  }

  return events;
}

/** Maps one event of a streaming response. */
export function mapStreamChunk(
  chunk: StreamResponse,
  streamState: A2AStreamState,
): ExternalRuntimeEvent[] {
  const payload = chunk.payload;
  if (!payload) return [];

  switch (payload.$case) {
    case 'message': {
      streamState.lastState = TaskState.TASK_STATE_COMPLETED;
      streamState.lastTaskId = undefined;
      const events = mapMessage(payload.value);
      if (events.some(e => e.type === 'text.delta')) {
        streamState.emittedText = true;
      }
      return events;
    }

    case 'statusUpdate': {
      const update = payload.value;
      const state = update.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
      const awaitingInput = AWAITING_INPUT_STATES.has(state);
      const isTerminal = TERMINAL_STATES.has(state);
      streamState.lastState = state;
      streamState.lastTaskId = isTerminal ? undefined : update.taskId;
      if (update.contextId) streamState.lastContextId = update.contextId;
      const statusText = extractMessageText(update.status?.message);
      if (statusText) streamState.lastStatusSummary = statusText;

      const events: ExternalRuntimeEvent[] = [
        {
          type: 'thread.state',
          ...(update.contextId
            ? { externalConversationId: update.contextId }
            : {}),
          externalTaskId: isTerminal ? '' : update.taskId,
          awaitingInput,
        },
      ];

      if (FAILED_STATES.has(state)) {
        events.push(...flushPendingArtifacts(streamState));
        events.push(
          buildFailureEvent(state, update.status?.message, streamState.secrets),
        );
        return events;
      }

      if (update.status?.message) {
        const partEvents = extractPartEvents(update.status.message.parts);
        if (partEvents.some(e => e.type === 'text.delta')) {
          streamState.emittedText = true;
        }
        events.push(...partEvents);
      }

      if (state === TaskState.TASK_STATE_CANCELED && !streamState.emittedText) {
        streamState.emittedText = true;
        events.push({
          type: 'text.delta',
          text: 'The remote A2A task was canceled.',
        });
      } else if (state === TaskState.TASK_STATE_AUTH_REQUIRED) {
        if (streamState.targetId) {
          events.push({
            type: 'auth.required',
            targetId: streamState.targetId,
            canAuthorize: streamState.canAuthorize,
            ...(statusText
              ? {
                  message: sanitizeErrorForLog(statusText, streamState.secrets),
                }
              : {
                  message:
                    'Authentication is required by the remote A2A agent to continue this task.',
                }),
          });
        } else if (!streamState.emittedText) {
          streamState.emittedText = true;
          events.push({
            type: 'text.delta',
            text: 'Authentication is required by the remote A2A agent to continue this task.',
          });
        }
      }

      if (isTerminal) {
        events.push(...flushPendingArtifacts(streamState));
      }

      return events;
    }

    case 'artifactUpdate': {
      const update = payload.value;
      const events: ExternalRuntimeEvent[] = [];
      if (update.contextId) streamState.lastContextId = update.contextId;
      if (update.taskId) streamState.lastTaskId = update.taskId;
      if (update.contextId || update.taskId) {
        events.push({
          type: 'thread.state',
          ...(update.contextId
            ? { externalConversationId: update.contextId }
            : {}),
          ...(update.taskId ? { externalTaskId: update.taskId } : {}),
        });
      }
      if (update.artifact) {
        const artifact = update.artifact;
        const id = artifact.artifactId;
        if (!id) {
          events.push(...extractArtifactEvents(artifact));
          return events;
        }
        const existing = streamState.pendingArtifacts.get(id);
        if (update.append && existing) {
          mergeArtifactParts(existing, artifact, true);
        } else {
          const buffered: BufferedArtifact = {
            artifact: { ...artifact, parts: [] },
            approxBytes: 0,
            truncated: false,
          };
          mergeArtifactParts(buffered, artifact, false);
          streamState.pendingArtifacts.set(id, buffered);
        }

        if (update.lastChunk) {
          const completed = streamState.pendingArtifacts.get(id)!;
          streamState.pendingArtifacts.delete(id);
          streamState.emittedArtifactIds.add(id);
          events.push(...extractArtifactEvents(completed.artifact));
        }
      }
      return events;
    }

    case 'task': {
      const task = payload.value;
      const state = task.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
      const isTerminal = TERMINAL_STATES.has(state);
      streamState.lastState = state;
      streamState.lastTaskId = isTerminal ? undefined : task.id;
      if (task.contextId) streamState.lastContextId = task.contextId;
      const statusText = extractMessageText(task.status?.message);
      if (statusText) streamState.lastStatusSummary = statusText;
      const pendingFlushed = isTerminal
        ? flushPendingArtifacts(streamState)
        : [];
      const snapshotEvents = mapTaskSnapshot(
        task,
        streamState.emittedText,
        streamState.emittedArtifactIds,
        streamState.secrets,
        streamState.targetId,
        streamState.canAuthorize,
      );
      if (snapshotEvents.some(e => e.type === 'text.delta')) {
        streamState.emittedText = true;
      }
      return [...pendingFlushed, ...snapshotEvents];
    }

    default:
      return [];
  }
}
