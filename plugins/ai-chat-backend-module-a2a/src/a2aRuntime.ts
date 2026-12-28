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
  AiChatTokenExchangeHandle,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  Role,
  TaskState,
  type AgentCard,
  type Message,
  type Part,
  type SendMessageRequest,
} from '@a2a-js/sdk';
import { A2AAuthRequiredError, A2AAuthResolver } from './A2AAuthResolver';
import { createA2AClientResolver, isTaskResult } from './a2aClient';
import {
  createA2AStreamState,
  extractMessageText,
  flushPendingArtifacts,
  IN_PROGRESS_STATES,
  mapMessage,
  mapStreamChunk,
  mapTaskSnapshot,
} from './a2aEvents';
import type { A2AActionTarget } from './actions';
import {
  collectSecrets,
  parseA2ARuntimeOptions,
  sanitizeErrorForLog,
  type A2ARuntimeOptions,
} from './config';
import { urlForLog, type DnsLookupFn } from './ssrf';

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
  /**
   * Optional allowlisted A2A targets from `aiChat.a2a.targets` used to resolve
   * an async task source and `detailUrlTemplate` when a long-running task
   * hands off to the async task panel.
   */
  targets?: Readonly<Record<string, A2AActionTarget>>;
  /**
   * Optional RFC 8693 token exchange handle used when an A2A agent enables
   * `auth.type: 'oauth2-token-exchange'`.
   */
  tokenExchange?: AiChatTokenExchangeHandle;
};

const MAX_REFERENCES_CHARS = 8_000;
const MAX_INBOUND_IMAGES = 8;
const MAX_INBOUND_IMAGE_BYTES = 10 * 1024 * 1024;

function cardSupportsImageInput(card: AgentCard): boolean {
  const modes = card.defaultInputModes ?? [];
  return modes.some(mode => {
    const normalized = mode.trim().toLowerCase();
    return normalized.startsWith('image/') || normalized === '*/*';
  });
}

function formatReferencesContext(
  references: readonly { ref: string; summary: string }[] | undefined,
): {
  block?: string;
  metadata?: Array<{ ref: string; summary: string }>;
} {
  if (!references || references.length === 0) return {};
  const lines: string[] = [];
  const meta: Array<{ ref: string; summary: string }> = [];
  let used = 0;
  for (const item of references) {
    const line = `${item.ref}: ${item.summary}`;
    const remaining = MAX_REFERENCES_CHARS - used;
    if (remaining <= 0) break;
    if (line.length <= remaining) {
      lines.push(line);
      meta.push({ ref: item.ref, summary: item.summary });
      used += line.length + 1;
    } else {
      const clipped = line.slice(0, remaining);
      lines.push(`${clipped}…`);
      meta.push({
        ref: item.ref,
        summary: item.summary.slice(
          0,
          Math.max(0, remaining - item.ref.length - 2),
        ),
      });
      used = MAX_REFERENCES_CHARS;
      break;
    }
  }
  if (lines.length === 0) return {};
  return {
    block: `References:\n${lines.join('\n')}`,
    metadata: meta,
  };
}

function formatDetailUrl(
  template: string | undefined,
  taskId: string,
): string | undefined {
  if (!template || !taskId) return undefined;
  return template.split('{taskId}').join(encodeURIComponent(taskId));
}

function resolveHandoffTarget(
  options: A2ARuntimeOptions,
  targets: Readonly<Record<string, A2AActionTarget>> | undefined,
): { source?: string; detailUrlTemplate?: string } {
  if (options.asyncTaskSource) {
    const matched = targets?.[options.asyncTaskSource];
    return {
      source: options.asyncTaskSource,
      detailUrlTemplate:
        options.detailUrlTemplate ?? matched?.detailUrlTemplate,
    };
  }
  if (targets) {
    for (const [id, target] of Object.entries(targets)) {
      if (target.agentCardUrl === options.agentCardUrl) {
        return {
          source: id,
          detailUrlTemplate:
            options.detailUrlTemplate ?? target.detailUrlTemplate,
        };
      }
    }
  }
  return { detailUrlTemplate: options.detailUrlTemplate };
}

/**
 * The `aiChat.a2a.targets` key that the async task panel polls (the
 * `namespace` of the task), or the agent id when no target matches.
 */
function resolveTargetKey(
  options: A2ARuntimeOptions,
  targets: Readonly<Record<string, A2AActionTarget>> | undefined,
  source: string,
  agentId: string,
): string {
  const sameCard = Object.entries(targets ?? {})
    .filter(([, target]) => target.agentCardUrl === options.agentCardUrl)
    .map(([id]) => id);
  if (sameCard.includes(source)) return source;
  return sameCard[0] ?? (targets?.[source] ? source : agentId);
}

function buildInProgressHandoffEvents(
  state: TaskState,
  taskId: string,
  contextId: string | undefined,
  summary: string | undefined,
  alreadyEmittedText: boolean,
  options: A2ARuntimeOptions,
  targets: Readonly<Record<string, A2AActionTarget>> | undefined,
  agentId: string,
): ExternalRuntimeEvent[] {
  const status =
    state === TaskState.TASK_STATE_SUBMITTED ? 'submitted' : 'working';
  const events: ExternalRuntimeEvent[] = [
    {
      type: 'thread.state',
      ...(contextId ? { externalConversationId: contextId } : {}),
      externalTaskId: taskId,
      awaitingInput: false,
    },
  ];
  const { source, detailUrlTemplate } = resolveHandoffTarget(options, targets);
  if (source) {
    const detailUrl = formatDetailUrl(detailUrlTemplate, taskId);
    events.push({
      type: 'async.task',
      source,
      taskId,
      status,
      ...(detailUrl !== undefined && { detailUrl }),
      ...(summary ? { summary } : {}),
      ids: {
        namespace: resolveTargetKey(options, targets, source, agentId),
        ...(contextId ? { workflowId: contextId } : {}),
      },
    });
    return events;
  }

  if (!alreadyEmittedText) {
    events.push({
      type: 'text.delta',
      text:
        summary ||
        `The remote A2A task (${taskId}) is still ${status} in the background. Send a follow-up message or cancel the task to manage it.`,
    });
  }
  return events;
}

async function buildSendMessageRequest(
  input: AgentRuntimeTurnInput,
  card: AgentCard,
  options: A2ARuntimeOptions,
): Promise<SendMessageRequest> {
  const formattedRefs = formatReferencesContext(input.context.references);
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
    ...(formattedRefs.metadata && {
      backstageReferences: formattedRefs.metadata,
    }),
  };

  const continuationTaskId =
    input.thread?.awaitingInput && input.thread.externalTaskId
      ? input.thread.externalTaskId
      : '';

  const parts: Part[] = [
    {
      content: { $case: 'text', value: input.message.text },
      metadata: undefined,
      filename: '',
      mediaType: 'text/plain',
    },
  ];

  if (formattedRefs.block) {
    parts.push({
      content: { $case: 'text', value: formattedRefs.block },
      metadata: undefined,
      filename: '',
      mediaType: 'text/plain',
    });
  }

  if (
    options.images &&
    cardSupportsImageInput(card) &&
    input.message.attachments &&
    input.message.attachments.length > 0
  ) {
    const selected = input.message.attachments.slice(0, MAX_INBOUND_IMAGES);
    for (const att of selected) {
      if (!att.mediaType.toLowerCase().startsWith('image/')) continue;
      const bytes = await att.bytes();
      if (bytes.byteLength > MAX_INBOUND_IMAGE_BYTES) continue;
      parts.push({
        content: { $case: 'raw', value: Buffer.from(bytes) },
        metadata: undefined,
        filename: att.id,
        mediaType: att.mediaType,
      });
    }
  }

  const message: Message = {
    messageId: randomUUID(),
    contextId: input.thread?.externalConversationId ?? '',
    taskId: continuationTaskId,
    role: Role.ROLE_USER,
    parts,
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
 * messaging, `resubscribeTask` recovery and async task handoff, multimodal
 * attachments, `input-required` / `auth-required` task preservation,
 * best-effort cancel, and SSRF protection.
 *
 * @public
 */
export function createA2AAgentRuntime(
  deps: A2AAgentRuntimeDeps = {},
): AgentRuntime {
  const authResolver = new A2AAuthResolver({
    fetchImpl: deps.fetchImpl,
    dnsLookup: deps.dnsLookup,
    now: deps.now,
    tokenExchange: deps.tokenExchange,
  });
  return createA2AAgentRuntimeWithAuth(deps, authResolver);
}

/** Package-internal factory sharing a single {@link A2AAuthResolver} with actions. */
export function createA2AAgentRuntimeWithAuth(
  deps: A2AAgentRuntimeDeps,
  authResolver: A2AAuthResolver,
): AgentRuntime {
  const resolveCardAndClient = createA2AClientResolver({
    fetchImpl: deps.fetchImpl,
    dnsLookup: deps.dnsLookup,
    now: deps.now,
    authResolver,
  });

  return {
    id: A2A_RUNTIME_ID,
    capabilities: {
      images: true,
      insertMessage: false,
      cancel: true,
    },

    async *runTurn(
      input: AgentRuntimeTurnInput,
    ): AsyncIterable<ExternalRuntimeEvent> {
      const options = parseA2ARuntimeOptions(input.options);
      const secrets = collectSecrets(options.auth);
      const canAuthorize =
        options.auth?.type === 'oauth2-user' &&
        authResolver.oauthManager !== undefined;

      try {
        const { card, client } = await resolveCardAndClient(options, {
          targetId: input.agentId,
          userRef: input.context.userEntityRef,
          idpToken: input.context.idpToken,
          signal: input.signal,
        });
        const request = await buildSendMessageRequest(input, card, options);
        const useStreaming =
          options.streaming && Boolean(card.capabilities?.streaming);

        if (useStreaming) {
          const streamState = createA2AStreamState(
            secrets,
            input.agentId,
            canAuthorize,
          );
          const waitController = new AbortController();
          let timedOut = false;
          const onCallerAbort = () => waitController.abort();
          if (input.signal.aborted) return;
          input.signal.addEventListener('abort', onCallerAbort, { once: true });
          const timer = setTimeout(() => {
            timedOut = true;
            waitController.abort();
          }, (options.syncWaitSeconds ?? 60) * 1000);

          try {
            let streamEndedEarly = false;
            try {
              for await (const chunk of client.sendMessageStream(request, {
                signal: waitController.signal,
              })) {
                for (const ev of mapStreamChunk(chunk, streamState)) {
                  yield ev;
                }
              }
            } catch (streamErr) {
              if (input.signal.aborted) return;
              if (streamErr instanceof A2AAuthRequiredError) {
                throw streamErr;
              }
              if (
                timedOut ||
                (streamState.lastState !== undefined &&
                  IN_PROGRESS_STATES.has(streamState.lastState) &&
                  streamState.lastTaskId)
              ) {
                streamEndedEarly = true;
              } else {
                throw streamErr;
              }
            }

            // If the stream closed or disconnected while still WORKING/SUBMITTED
            // within the syncWaitSeconds budget, attempt 1 resubscribeTask.
            if (
              !input.signal.aborted &&
              !timedOut &&
              streamState.lastState !== undefined &&
              IN_PROGRESS_STATES.has(streamState.lastState) &&
              streamState.lastTaskId &&
              typeof client.resubscribeTask === 'function'
            ) {
              try {
                for await (const chunk of client.resubscribeTask(
                  { tenant: '', id: streamState.lastTaskId },
                  { signal: waitController.signal },
                )) {
                  for (const ev of mapStreamChunk(chunk, streamState)) {
                    yield ev;
                  }
                }
              } catch (resubErr) {
                if (input.signal.aborted) return;
                if (resubErr instanceof A2AAuthRequiredError) {
                  throw resubErr;
                }
                if (!timedOut && !streamEndedEarly) {
                  deps.logger?.warn('A2A resubscribeTask ended early', {
                    agentId: input.agentId,
                    sessionId: input.sessionId,
                    taskId: streamState.lastTaskId,
                    error: sanitizeErrorForLog(resubErr, secrets),
                  });
                }
              }
            }

            for (const ev of flushPendingArtifacts(streamState)) {
              yield ev;
            }

            if (
              !input.signal.aborted &&
              streamState.lastState !== undefined &&
              IN_PROGRESS_STATES.has(streamState.lastState) &&
              streamState.lastTaskId
            ) {
              for (const ev of buildInProgressHandoffEvents(
                streamState.lastState,
                streamState.lastTaskId,
                streamState.lastContextId,
                streamState.lastStatusSummary,
                streamState.emittedText,
                options,
                deps.targets,
                input.agentId,
              )) {
                yield ev;
              }
            }
          } finally {
            clearTimeout(timer);
            input.signal.removeEventListener('abort', onCallerAbort);
          }
          return;
        }

        const result = await client.sendMessage(request, {
          signal: input.signal,
        });

        if (isTaskResult(result)) {
          const snapshotEvents = mapTaskSnapshot(
            result,
            false,
            new Set(),
            secrets,
            input.agentId,
            canAuthorize,
          );
          let emittedText = false;
          for (const ev of snapshotEvents) {
            if (ev.type === 'text.delta') emittedText = true;
            yield ev;
          }
          const state =
            result.status?.state ?? TaskState.TASK_STATE_UNSPECIFIED;
          if (IN_PROGRESS_STATES.has(state) && result.id) {
            for (const ev of buildInProgressHandoffEvents(
              state,
              result.id,
              result.contextId || undefined,
              extractMessageText(result.status?.message) || undefined,
              emittedText,
              options,
              deps.targets,
              input.agentId,
            )) {
              yield ev;
            }
          }
        } else {
          for (const ev of mapMessage(result)) {
            yield ev;
          }
        }
      } catch (err) {
        if (input.signal.aborted) {
          return;
        }
        if (err instanceof A2AAuthRequiredError) {
          yield {
            type: 'thread.state',
            ...(input.thread?.externalConversationId
              ? {
                  externalConversationId: input.thread.externalConversationId,
                }
              : {}),
            ...(input.thread?.externalTaskId
              ? { externalTaskId: input.thread.externalTaskId }
              : {}),
            awaitingInput: true,
          };
          yield {
            type: 'auth.required',
            targetId: err.targetId,
            canAuthorize,
            message: err.message,
          };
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
