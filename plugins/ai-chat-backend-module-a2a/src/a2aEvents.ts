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
    case 'raw':
      return {
        type: 'artifact',
        ...(name ? { name } : {}),
        mimeType: part.mediaType || 'application/octet-stream',
        data: {
          bytes: content.value.byteLength,
          ...(part.filename ? { filename: part.filename } : {}),
        },
      };
    default:
      return undefined;
  }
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

/**
 * Maps the state, the message, and the artifacts of a task. Throws when the
 * remote task failed or was rejected.
 */
export function mapTaskSnapshot(
  task: Task,
  alreadyEmittedText: boolean,
  emittedArtifactIds: Set<string>,
): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  const state = task.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
  const awaitingInput = state === TaskState.TASK_STATE_INPUT_REQUIRED;
  const isTerminal = TERMINAL_STATES.has(state);

  events.push({
    type: 'thread.state',
    ...(task.contextId ? { externalConversationId: task.contextId } : {}),
    externalTaskId: isTerminal ? '' : task.id,
    awaitingInput,
  });

  if (task.status?.message && !alreadyEmittedText) {
    events.push(...extractPartEvents(task.status.message.parts));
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

  if (FAILED_STATES.has(state)) {
    throw new Error(`A2A remote task ended in state ${state}`);
  }

  return events;
}

/** Maps one event of a streaming response. */
export function mapStreamChunk(
  chunk: StreamResponse,
  streamState: { emittedText: boolean; emittedArtifactIds: Set<string> },
): ExternalRuntimeEvent[] {
  const payload = chunk.payload;
  if (!payload) return [];

  switch (payload.$case) {
    case 'message': {
      const events = mapMessage(payload.value);
      if (events.some(e => e.type === 'text.delta')) {
        streamState.emittedText = true;
      }
      return events;
    }

    case 'statusUpdate': {
      const update = payload.value;
      const state = update.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
      const awaitingInput = state === TaskState.TASK_STATE_INPUT_REQUIRED;
      const isTerminal = TERMINAL_STATES.has(state);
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
      if (update.status?.message) {
        const partEvents = extractPartEvents(update.status.message.parts);
        if (partEvents.some(e => e.type === 'text.delta')) {
          streamState.emittedText = true;
        }
        events.push(...partEvents);
      }
      if (FAILED_STATES.has(state)) {
        throw new Error(`A2A remote task ended in state ${state}`);
      }
      return events;
    }

    case 'artifactUpdate': {
      const update = payload.value;
      const events: ExternalRuntimeEvent[] = [];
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
        if (update.artifact.artifactId) {
          streamState.emittedArtifactIds.add(update.artifact.artifactId);
        }
        events.push(...extractArtifactEvents(update.artifact));
      }
      return events;
    }

    case 'task': {
      return mapTaskSnapshot(
        payload.value,
        streamState.emittedText,
        streamState.emittedArtifactIds,
      );
    }

    default:
      return [];
  }
}
