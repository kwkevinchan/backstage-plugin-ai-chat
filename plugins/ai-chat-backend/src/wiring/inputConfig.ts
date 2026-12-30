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
  resolvePageContextRoutes,
  type ChatInputConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AgentDefinition } from '@kwkevinchan/ai-chat-harness';
import type { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { inputConfigOf } from '../adapters/http/controllers/attachments';
import type { ModelCatalog } from '../application';
import type { AiChatConfig } from '../config';

/** The answer of `GET /input-config`. */
export function wireInputConfig(deps: {
  aiChat: AiChatConfig;
  models: ModelCatalog;
  agents: readonly AgentDefinition[];
  defaultAgentId: string;
  extensions: AiChatHarnessRegistry;
  delegationActive: boolean;
}): ChatInputConfig {
  const { aiChat, models, agents, extensions } = deps;
  const { input, delegation } = aiChat;
  const { sources } = aiChat.asyncTasks;
  return inputConfigOf({
    images: {
      enabled: aiChat.llm.images,
      maxPerMessage: input.images.maxPerMessage,
      maxBytes: input.images.maxBytes,
      maxBytesPerInput: input.images.maxBytesPerInput,
      maxPendingPerSession: input.images.maxPendingPerSession,
    },
    insertMaxPerRun: input.insertMaxPerRun,
    queueMaxMessages: input.queueMaxMessages,
    references: input.references,
    quickPrompts: aiChat.quickPrompts,
    context: { tokenBudget: aiChat.context.tokenBudget },
    models: models.list(),
    agentModels: models.agentModelsOf(agents),
    defaultAgentId: deps.defaultAgentId,
    pageSnapshot: input.pageSnapshot,
    pageContext: {
      routes: resolvePageContextRoutes(aiChat.pageContext.routes),
    },
    tokenExchange: { enabled: aiChat.tokenExchange.enabled },
    allowAutoApproveTasks: sources.some(
      source => source.allowAutoApprove === true,
    ),
    directStarts: sources.flatMap(source =>
      source.directStart
        ? [
            {
              sourceId: source.id,
              title: source.directStart.title,
              inputSchema: source.directStart.inputSchema,
            },
          ]
        : [],
    ),
    memories: {
      // The memory module registers the first two; `personal-memory` is the
      // single provider of its earlier versions.
      enabled: [
        'personal-memory-core',
        'personal-memory-recall',
        'personal-memory',
      ].some(id => extensions.hasContextProvider(id)),
    },
    sharing: { signedInUsers: aiChat.sharing.signedInUsers.enabled },
    ...(sources.length > 0 && { asyncTasks: { enabled: true } }),
    ...(deps.delegationActive && {
      delegation: {
        enabled: true,
        ...(delegation.offlineAuth?.enabled
          ? { offlineAuthEnabled: true }
          : {}),
        ...(delegation.workflowUiBaseUrl
          ? { workflowUiBaseUrl: delegation.workflowUiBaseUrl }
          : {}),
      },
    }),
  });
}
