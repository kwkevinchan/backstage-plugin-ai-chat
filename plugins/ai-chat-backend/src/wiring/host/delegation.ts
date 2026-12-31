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

import { createCatalogWorkflowTargetResolver } from '../../adapters/backstage/resolveWorkflowTarget';
import { DefaultDelegationOfflineAuthAdapter } from '../../adapters/delegation/OfflineOAuthAdapter';
import {
  DEFAULT_NOTIFICATION_LINK_PATH,
  DelegationService,
  DraftExecutionPlan,
  type ModelCatalog,
  type RunTelemetry,
} from '../../application';
import { delegationDefaults } from '../../config/delegation';
import type { HostPorts } from '../../host';

/** The delegations; `undefined` when the host has none. */
export function createDelegationService(
  ports: HostPorts,
  models: ModelCatalog,
  telemetry: RunTelemetry,
): DelegationService | undefined {
  const cfg = ports.delegation;
  if (!cfg) return undefined;
  const { logger } = ports;
  const defaults = delegationDefaults();
  return new DelegationService({
    sessions: ports.sessions,
    items: ports.items,
    shares: ports.shares,
    access: ports.access,
    agents: ports.agents,
    models,
    tools: ports.tools,
    store: cfg.store,
    workflowClient: cfg.workflowClient,
    offlineAuthPort: new DefaultDelegationOfflineAuthAdapter(
      logger,
      cfg.fetchImpl,
    ),
    telemetry,
    ...(cfg.catalog
      ? {
          targetResolver: createCatalogWorkflowTargetResolver(cfg.catalog),
        }
      : {}),
    ...(cfg.grant ? { grant: cfg.grant } : {}),
    ...(cfg.offlineAuth ? { offlineAuth: cfg.offlineAuth } : {}),
    clock: ports.clock,
    ids: ports.ids,
    logger,
    drafter: new DraftExecutionPlan({ logger, ...cfg.draft }),
    maxChainsPerUser: cfg.maxChainsPerUser ?? defaults.maxChainsPerUser,
    maxStepsPerChain: cfg.maxStepsPerChain ?? defaults.maxStepsPerChain,
    defaultPlanTtlSeconds:
      cfg.defaultPlanTtlSeconds ?? defaults.defaults.planTtlSeconds,
    approvalTimeoutSeconds:
      cfg.approvalTimeoutSeconds ?? defaults.defaults.approvalTimeoutSeconds,
    toolCategories: cfg.toolCategories ?? {},
    toolSummaries: cfg.toolSummaries,
    delegationDeny: cfg.deny ?? [],
    denyEntities: cfg.denyEntities ?? [],
    workflows: cfg.workflows ?? [],
    upperBound: cfg.upperBound ?? {
      ...defaults.upperBound,
      allowedTools: ['*'],
    },
    autoApprove: cfg.autoApprove ?? defaults.autoApprove,
    circuitBreakerMaxBlockedCalls:
      cfg.circuitBreaker?.maxBlockedCalls ??
      defaults.circuitBreaker.maxBlockedCalls,
    autoApproveCooldownHours:
      cfg.circuitBreaker?.autoApproveCooldownHours ??
      defaults.circuitBreaker.autoApproveCooldownHours,
    notificationLinkPath:
      ports.notificationLinkPath ?? DEFAULT_NOTIFICATION_LINK_PATH,
  });
}
