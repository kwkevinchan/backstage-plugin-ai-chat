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
import { Role, type Message, type SendMessageRequest } from '@a2a-js/sdk';
import { createA2AClientResolver, isTaskResult } from './a2aClient';
import { mapMessage, mapStreamChunk, mapTaskSnapshot } from './a2aEvents';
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
};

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
  const resolveCardAndClient = createA2AClientResolver(deps);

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
          for (const ev of mapMessage(result)) {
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
