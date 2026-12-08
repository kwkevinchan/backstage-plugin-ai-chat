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

import { randomUUID } from 'node:crypto';
import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  Role,
  TaskState,
  type AgentCard,
  type Artifact,
  type Message,
  type Part,
  type SendMessageRequest,
  type SendMessageResult,
  type StreamResponse,
  type Task,
} from '@a2a-js/sdk';
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
  RestTransportFactory,
  type Client,
} from '@a2a-js/sdk/client';
import {
  buildAuthHeaders,
  collectSecrets,
  parseA2ARuntimeOptions,
  sanitizeErrorForLog,
  type A2ARuntimeOptions,
} from './config';
import {
  assertSafeA2AUrl,
  createSafeFetch,
  urlForLog,
  type DnsLookupFn,
} from './ssrf';

/**
 * Runtime identifier registered by {@link aiChatA2AModule}.
 * Referenced via `aiChat.agents.<id>.runtime: a2a`.
 *
 * @public
 */
export const A2A_RUNTIME_ID = 'a2a';

/**
 * Optional dependencies for {@link createA2AAgentRuntime}.
 *
 * @public
 */
export type A2AAgentRuntimeDeps = {
  logger?: LoggerService;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
};

type CachedCard = {
  card: AgentCard;
  expiresAt: number;
};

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

function isTaskResult(result: SendMessageResult): result is Task {
  return 'status' in result && !('parts' in result);
}

function resolveCardFetchArgs(options: A2ARuntimeOptions): {
  baseUrl: string;
  path?: string;
} {
  if (options.agentCardPath !== undefined) {
    return { baseUrl: options.agentCardUrl, path: options.agentCardPath };
  }
  const parsed = new URL(options.agentCardUrl);
  if (parsed.pathname.endsWith('.json')) {
    return { baseUrl: options.agentCardUrl, path: '' };
  }
  return { baseUrl: options.agentCardUrl };
}

function extractPartEvents(
  parts: readonly Part[],
  artifactName?: string,
): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  for (const part of parts) {
    const content = part.content;
    if (!content) continue;
    switch (content.$case) {
      case 'text': {
        if (content.value.length > 0) {
          events.push({ type: 'text.delta', text: content.value });
        }
        break;
      }
      case 'data': {
        events.push({
          type: 'artifact',
          ...(artifactName || part.filename
            ? { name: artifactName ?? part.filename }
            : {}),
          mimeType: part.mediaType || 'application/json',
          data: content.value,
        });
        break;
      }
      case 'url': {
        events.push({
          type: 'artifact',
          ...(artifactName || part.filename
            ? { name: artifactName ?? part.filename }
            : {}),
          ...(part.mediaType ? { mimeType: part.mediaType } : {}),
          data: { url: content.value },
        });
        break;
      }
      case 'raw': {
        events.push({
          type: 'artifact',
          ...(artifactName || part.filename
            ? { name: artifactName ?? part.filename }
            : {}),
          mimeType: part.mediaType || 'application/octet-stream',
          data: {
            bytes: content.value.byteLength,
            ...(part.filename ? { filename: part.filename } : {}),
          },
        });
        break;
      }
      default:
        break;
    }
  }
  return events;
}

function extractArtifactEvents(artifact: Artifact): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  const name = artifact.name || artifact.artifactId || undefined;
  for (const part of artifact.parts) {
    const content = part.content;
    if (!content) continue;
    switch (content.$case) {
      case 'text': {
        if (content.value.length > 0) {
          events.push({
            type: 'artifact',
            ...(name ? { name } : {}),
            mimeType: part.mediaType || 'text/plain',
            data: content.value,
          });
        }
        break;
      }
      case 'data': {
        events.push({
          type: 'artifact',
          ...(name ? { name } : {}),
          mimeType: part.mediaType || 'application/json',
          data: content.value,
        });
        break;
      }
      case 'url': {
        events.push({
          type: 'artifact',
          ...(name ? { name } : {}),
          ...(part.mediaType ? { mimeType: part.mediaType } : {}),
          data: { url: content.value },
        });
        break;
      }
      case 'raw': {
        events.push({
          type: 'artifact',
          ...(name ? { name } : {}),
          mimeType: part.mediaType || 'application/octet-stream',
          data: {
            bytes: content.value.byteLength,
            ...(part.filename ? { filename: part.filename } : {}),
          },
        });
        break;
      }
      default:
        break;
    }
  }
  return events;
}

function buildSendMessageRequest(
  input: AgentRuntimeTurnInput,
): SendMessageRequest {
  const contextMetadata: Record<string, unknown> = {
    backstageUserRef: input.context.userEntityRef,
    backstageSessionId: input.sessionId,
    backstageAgentId: input.agentId,
    ...(input.context.sessionEntityRef && {
      backstageEntityRef: input.context.sessionEntityRef,
    }),
    ...(input.context.page?.path && {
      backstagePagePath: input.context.page.path,
    }),
    ...(input.isFirstTurn &&
      input.context.entitySummary && {
        backstageEntitySummary: input.context.entitySummary,
      }),
  };

  const continuationTaskId =
    input.thread?.awaitingInput && input.thread.externalTaskId
      ? input.thread.externalTaskId
      : '';

  const message: Message = {
    messageId: randomUUID(),
    contextId: input.thread?.externalConversationId ?? '',
    taskId: continuationTaskId,
    role: Role.ROLE_USER,
    parts: [
      {
        content: { $case: 'text', value: input.message.text },
        metadata: undefined,
        filename: '',
        mediaType: 'text/plain',
      },
    ],
    metadata: contextMetadata,
    extensions: [],
    referenceTaskIds: [],
  };

  return {
    tenant: '',
    message,
    configuration: {
      acceptedOutputModes: ['text/plain', 'text/markdown', 'application/json'],
      taskPushNotificationConfig: undefined,
      returnImmediately: false,
    },
    metadata: contextMetadata,
  };
}

/**
 * Creates an `AgentRuntime` backed by `@a2a-js/sdk` supporting A2A v0.3
 * and v1.0 servers, Agent Card discovery and caching, streaming / synchronous
 * messaging, `input-required` multi-turn continuation, best-effort cancel, and
 * SSRF protection.
 *
 * @public
 */
export function createA2AAgentRuntime(
  deps: A2AAgentRuntimeDeps = {},
): AgentRuntime {
  const cardCache = new Map<string, CachedCard>();
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch;

  async function resolveCardAndClient(options: A2ARuntimeOptions): Promise<{
    card: AgentCard;
    client: Client;
  }> {
    const urlOptions = {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: deps.dnsLookup,
    };

    await assertSafeA2AUrl(options.agentCardUrl, urlOptions);

    const safeFetch = createSafeFetch(baseFetch, {
      ...urlOptions,
      authHeaders: buildAuthHeaders(options.auth),
    });

    const cardResolver = new DefaultAgentCardResolver({
      fetchImpl: safeFetch,
      legacyCompat: { enabled: true },
    });

    const cacheKey = `${options.agentCardUrl}|${options.agentCardPath ?? ''}`;
    const cached = cardCache.get(cacheKey);
    let card: AgentCard;

    if (cached && cached.expiresAt > now()) {
      card = cached.card;
    } else {
      const { baseUrl, path } = resolveCardFetchArgs(options);
      card = await cardResolver.resolve(baseUrl, path);

      if (!card.supportedInterfaces || card.supportedInterfaces.length === 0) {
        throw new Error(
          'A2A Agent Card does not declare any supported interface',
        );
      }

      for (const iface of card.supportedInterfaces) {
        await assertSafeA2AUrl(iface.url, urlOptions);
      }

      if (options.cardCacheTtlSeconds > 0) {
        cardCache.set(cacheKey, {
          card,
          expiresAt: now() + options.cardCacheTtlSeconds * 1000,
        });
      }
    }

    const factory = new ClientFactory({
      transports: [
        new JsonRpcTransportFactory({
          fetchImpl: safeFetch,
          legacyCompat: { enabled: true },
        }),
        new RestTransportFactory({
          fetchImpl: safeFetch,
          legacyCompat: { enabled: true },
        }),
      ],
      cardResolver,
    });

    const client = await factory.createFromAgentCard(card);
    return { card, client };
  }

  return {
    id: A2A_RUNTIME_ID,
    capabilities: {
      images: false,
      insertMessage: false,
      cancel: true,
    },

    async *runTurn(
      input: AgentRuntimeTurnInput,
    ): AsyncIterable<ExternalRuntimeEvent> {
      const options = parseA2ARuntimeOptions(input.options);
      const secrets = collectSecrets(options.auth);

      try {
        const { card, client } = await resolveCardAndClient(options);
        const request = buildSendMessageRequest(input);
        const useStreaming =
          options.streaming && Boolean(card.capabilities?.streaming);

        if (useStreaming) {
          const streamState = {
            emittedText: false,
            emittedArtifactIds: new Set<string>(),
          };

          for await (const chunk of client.sendMessageStream(request, {
            signal: input.signal,
          })) {
            for (const ev of mapStreamChunk(chunk, streamState)) {
              yield ev;
            }
          }
          return;
        }

        const result = await client.sendMessage(request, {
          signal: input.signal,
        });

        if (isTaskResult(result)) {
          for (const ev of mapTaskSnapshot(result, false, new Set())) {
            yield ev;
          }
        } else {
          if (result.contextId || result.taskId) {
            yield {
              type: 'thread.state',
              ...(result.contextId
                ? { externalConversationId: result.contextId }
                : {}),
              externalTaskId: '',
              awaitingInput: false,
            };
          }
          for (const ev of extractPartEvents(result.parts)) {
            yield ev;
          }
        }
      } catch (err) {
        if (input.signal.aborted) {
          return;
        }
        deps.logger?.error('A2A runtime turn failed', {
          agentId: input.agentId,
          sessionId: input.sessionId,
          runId: input.runId,
          endpoint: urlForLog(options.agentCardUrl),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('A2A upstream request failed');
      }
    },

    async cancel(input) {
      if (!input.externalTaskId) return;
      let options: A2ARuntimeOptions;
      try {
        options = parseA2ARuntimeOptions(input.options);
      } catch {
        return;
      }
      const secrets = collectSecrets(options.auth);
      try {
        const { client } = await resolveCardAndClient(options);
        await client.cancelTask({
          tenant: '',
          id: input.externalTaskId,
          metadata: undefined,
        });
      } catch (err) {
        deps.logger?.warn('A2A remote task cancellation failed', {
          taskId: input.externalTaskId,
          endpoint: urlForLog(options.agentCardUrl),
          error: sanitizeErrorForLog(err, secrets),
        });
      }
    },
  };
}

function mapTaskSnapshot(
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

function mapStreamChunk(
  chunk: StreamResponse,
  streamState: { emittedText: boolean; emittedArtifactIds: Set<string> },
): ExternalRuntimeEvent[] {
  const payload = chunk.payload;
  if (!payload) return [];

  switch (payload.$case) {
    case 'message': {
      const msg = payload.value;
      const events: ExternalRuntimeEvent[] = [];
      if (msg.contextId || msg.taskId) {
        events.push({
          type: 'thread.state',
          ...(msg.contextId ? { externalConversationId: msg.contextId } : {}),
          externalTaskId: '',
          awaitingInput: false,
        });
      }
      const partEvents = extractPartEvents(msg.parts);
      if (partEvents.some(e => e.type === 'text.delta')) {
        streamState.emittedText = true;
      }
      events.push(...partEvents);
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
