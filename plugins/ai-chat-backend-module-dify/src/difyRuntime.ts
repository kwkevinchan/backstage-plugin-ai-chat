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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  parseDifyRuntimeOptions,
  sanitizeErrorForLog,
  type DifyRuntimeOptions,
} from './config';
import { safeFetchRequest, urlForLog, type DnsLookupFn } from './ssrf';

/**
 * Runtime identifier registered by {@link aiChatDifyModule}.
 * Referenced via `aiChat.agents.<id>.runtime: dify`.
 *
 * @public
 */
export const DIFY_RUNTIME_ID = 'dify';

/**
 * Optional dependencies for {@link createDifyAgentRuntime}.
 *
 * @public
 */
export type DifyAgentRuntimeDeps = {
  logger?: LoggerService;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
};

type DifyBlockingResponse = {
  conversation_id?: string;
  task_id?: string;
  message_id?: string;
  answer?: string;
};

type DifyStreamEvent = {
  event?: string;
  conversation_id?: string;
  task_id?: string;
  answer?: string;
  thought?: string;
  tool?: string;
  tool_input?: string;
  observation?: string;
  message?: string;
};

const MAX_TRACKED_TASK_USERS = 256;

function buildEntityContextValue(input: AgentRuntimeTurnInput): string {
  const parts: string[] = [];
  if (input.context.sessionEntityRef) {
    parts.push(`Entity: ${input.context.sessionEntityRef}`);
  }
  if (input.context.page?.path) {
    parts.push(`Page: ${input.context.page.path}`);
  }
  if (input.context.entitySummary) {
    parts.push(input.context.entitySummary);
  }
  if (input.context.references && input.context.references.length > 0) {
    const refs = input.context.references
      .map(ref => `${ref.ref}: ${ref.summary}`)
      .join('\n');
    parts.push(`References:\n${refs}`);
  }
  return parts.join('\n');
}

function buildFirstTurnInputs(
  input: AgentRuntimeTurnInput,
  options: DifyRuntimeOptions,
): Record<string, string> {
  if (!input.isFirstTurn) {
    return {};
  }
  const inputs: Record<string, string> = {
    ...(options.defaultInputs ?? {}),
  };
  if (options.entityContextInputKey) {
    const contextText = buildEntityContextValue(input);
    if (contextText.length > 0) {
      inputs[options.entityContextInputKey] = contextText;
    }
  }
  return inputs;
}

async function* parseSseDataLines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload.length > 0) {
            yield payload;
          }
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    const tail = buffer.replace(/\r$/, '');
    if (tail.startsWith('data:')) {
      const payload = tail.slice(5).trim();
      if (payload.length > 0) {
        yield payload;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Creates an `AgentRuntime` backed by Dify's `/v1/chat-messages` API with
 * first-turn `inputs` injection, multi-turn `conversation_id` persistence,
 * blocking / streaming modes, `cancel()` via `/stop`, and SSRF protection.
 *
 * @public
 */
export function createDifyAgentRuntime(
  deps: DifyAgentRuntimeDeps = {},
): AgentRuntime {
  const baseFetch = deps.fetchImpl ?? globalThis.fetch;
  const taskUsers = new Map<string, string>();

  function rememberTaskUser(taskId: string, user: string): void {
    if (taskUsers.size >= MAX_TRACKED_TASK_USERS) {
      const oldestKey = taskUsers.keys().next().value;
      if (oldestKey !== undefined) {
        taskUsers.delete(oldestKey);
      }
    }
    taskUsers.set(taskId, user);
  }

  return {
    id: DIFY_RUNTIME_ID,
    capabilities: {
      images: false,
      insertMessage: false,
      cancel: true,
    },

    async *runTurn(
      input: AgentRuntimeTurnInput,
    ): AsyncIterable<ExternalRuntimeEvent> {
      const options = parseDifyRuntimeOptions(input.options);
      const endpoint = `${options.baseUrl}/v1/chat-messages`;
      const secrets = [options.apiKey];

      try {
        const payload = {
          inputs: buildFirstTurnInputs(input, options),
          query: input.message.text,
          response_mode: options.responseMode,
          conversation_id: input.thread?.externalConversationId ?? '',
          user: input.context.userEntityRef,
        };

        const response = await safeFetchRequest(
          baseFetch,
          endpoint,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept:
                options.responseMode === 'streaming'
                  ? 'text/event-stream, application/json'
                  : 'application/json',
            },
            body: JSON.stringify(payload),
            signal: input.signal,
          },
          {
            allowHttp: options.allowHttp,
            allowPrivateNetwork: options.allowPrivateNetwork,
            dnsLookup: deps.dnsLookup,
            authHeaders: {
              Authorization: `Bearer ${options.apiKey}`,
            },
          },
        );

        if (!response.ok) {
          throw new Error(`Dify API returned HTTP ${response.status}`);
        }

        if (options.responseMode === 'blocking') {
          const data = (await response.json()) as DifyBlockingResponse;
          if (data.conversation_id || data.task_id) {
            yield {
              type: 'thread.state',
              ...(data.conversation_id
                ? { externalConversationId: data.conversation_id }
                : {}),
              externalTaskId: '',
              awaitingInput: false,
            };
          }
          if (typeof data.answer === 'string' && data.answer.length > 0) {
            yield { type: 'text.delta', text: data.answer };
          }
          return;
        }

        if (!response.body) {
          throw new Error('Dify streaming response has no body');
        }

        let lastConversationId = input.thread?.externalConversationId;
        let lastTaskId: string | undefined;

        for await (const rawData of parseSseDataLines(response.body)) {
          if (input.signal.aborted) {
            return;
          }
          let ev: DifyStreamEvent;
          try {
            ev = JSON.parse(rawData) as DifyStreamEvent;
          } catch {
            continue;
          }

          if (ev.conversation_id) {
            lastConversationId = ev.conversation_id;
          }
          if (ev.task_id) {
            lastTaskId = ev.task_id;
            rememberTaskUser(ev.task_id, input.context.userEntityRef);
          }

          switch (ev.event) {
            case 'message':
            case 'agent_message': {
              if (ev.conversation_id || ev.task_id) {
                yield {
                  type: 'thread.state',
                  ...(lastConversationId
                    ? { externalConversationId: lastConversationId }
                    : {}),
                  ...(lastTaskId ? { externalTaskId: lastTaskId } : {}),
                  awaitingInput: false,
                };
              }
              if (typeof ev.answer === 'string' && ev.answer.length > 0) {
                yield { type: 'text.delta', text: ev.answer };
              }
              break;
            }

            case 'agent_thought': {
              if (typeof ev.thought === 'string' && ev.thought.length > 0) {
                yield { type: 'reasoning.delta', text: ev.thought };
              }
              break;
            }

            case 'message_end': {
              if (lastTaskId) {
                taskUsers.delete(lastTaskId);
              }
              yield {
                type: 'thread.state',
                ...(lastConversationId
                  ? { externalConversationId: lastConversationId }
                  : {}),
                externalTaskId: '',
                awaitingInput: false,
              };
              break;
            }

            case 'error': {
              throw new Error(ev.message || 'Dify stream emitted error event');
            }

            default:
              break;
          }
        }
      } catch (err) {
        if (input.signal.aborted) {
          return;
        }
        deps.logger?.error('Dify runtime turn failed', {
          agentId: input.agentId,
          sessionId: input.sessionId,
          runId: input.runId,
          endpoint: urlForLog(endpoint),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('Dify upstream request failed');
      }
    },

    async cancel(input) {
      if (!input.externalTaskId) return;
      let options: DifyRuntimeOptions;
      try {
        options = parseDifyRuntimeOptions(input.options);
      } catch {
        return;
      }
      const user = taskUsers.get(input.externalTaskId) ?? 'backstage';
      taskUsers.delete(input.externalTaskId);
      const stopUrl = `${options.baseUrl}/v1/chat-messages/${encodeURIComponent(
        input.externalTaskId,
      )}/stop`;
      try {
        const res = await safeFetchRequest(
          baseFetch,
          stopUrl,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ user }),
          },
          {
            allowHttp: options.allowHttp,
            allowPrivateNetwork: options.allowPrivateNetwork,
            dnsLookup: deps.dnsLookup,
            authHeaders: {
              Authorization: `Bearer ${options.apiKey}`,
            },
          },
        );
        if (!res.ok) {
          throw new Error(`Dify stop returned HTTP ${res.status}`);
        }
      } catch (err) {
        deps.logger?.warn('Dify task cancellation failed', {
          taskId: input.externalTaskId,
          endpoint: urlForLog(stopUrl),
          error: sanitizeErrorForLog(err, [options.apiKey]),
        });
      }
    },
  };
}
