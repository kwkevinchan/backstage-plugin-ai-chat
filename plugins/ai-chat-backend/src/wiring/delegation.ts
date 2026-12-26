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

import type { AuthService, LoggerService } from '@backstage/backend-plugin-api';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { DelegationWorkflowClient } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Clock } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import { KnexDelegationStore } from '../adapters/persistence';
import type { AiChatConfig } from '../config';
import type { HostPorts } from '../host';

/**
 * What the host needs for delegations. `undefined` when they are off, or when
 * no module gave a workflow client; the log says why.
 */
export function wireDelegation(deps: {
  aiChat: AiChatConfig;
  workflowClient: DelegationWorkflowClient | undefined;
  db: Knex;
  clock: Clock;
  catalogService: CatalogService;
  auth: AuthService;
  logger: LoggerService;
}): HostPorts['delegation'] {
  const { aiChat, workflowClient, catalogService, auth, logger } = deps;
  const { delegation } = aiChat;
  if (!delegation.active || !workflowClient) {
    if (delegation.enabled) {
      logger.warn(
        delegation.disabledReason ??
          'aiChat.delegation.enabled is true, but no DelegationWorkflowClient module is installed; delegation will remain inactive',
      );
    }
    return undefined;
  }
  if (delegation.draftTimeoutSeconds >= aiChat.toolTimeoutSeconds) {
    logger.warn(
      'aiChat.delegation.draftTimeoutSeconds is not less than aiChat.toolTimeoutSeconds, so the tool stops a slow plan draft first',
    );
  }
  return {
    store: new KnexDelegationStore(deps.db, deps.clock),
    workflowClient,
    catalog: {
      getEntityByRef: async (entityRef, options) => {
        const credentials =
          options?.credentials ?? (await auth.getOwnServiceCredentials());
        return catalogService.getEntityByRef(entityRef, { credentials });
      },
    },
    ...(delegation.grant && { grant: delegation.grant }),
    ...(delegation.offlineAuth && { offlineAuth: delegation.offlineAuth }),
    maxChainsPerUser: delegation.maxChainsPerUser,
    maxStepsPerChain: delegation.maxStepsPerChain,
    defaultPlanTtlSeconds: delegation.defaults.planTtlSeconds,
    approvalTimeoutSeconds: delegation.defaults.approvalTimeoutSeconds,
    toolCategories: delegation.toolCategories,
    toolSummaries: delegation.toolSummaries,
    deny: delegation.deny,
    denyEntities: delegation.denyEntities,
    workflows: delegation.workflows,
    upperBound: delegation.upperBound,
    autoApprove: delegation.autoApprove,
    circuitBreaker: delegation.circuitBreaker,
    draft: {
      timeoutMs: delegation.draftTimeoutSeconds * 1000,
      ...(aiChat.delegationDraftPrompt !== undefined && {
        systemPrompt: aiChat.delegationDraftPrompt,
      }),
      ...(delegation.draftReasoningEffort && {
        reasoningEffort: delegation.draftReasoningEffort,
      }),
    },
  };
}
