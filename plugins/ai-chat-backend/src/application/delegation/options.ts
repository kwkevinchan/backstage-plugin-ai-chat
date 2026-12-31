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

import type {
  Clock,
  IdGenerator,
  ItemLog,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { DelegationBudgetLimit } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DelegationWorkflowClient } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type {
  DelegationGrantConfig,
  DelegationOfflineAuthConfig,
  PlanAutoApproveTemplate,
  PlanUpperBoundTemplate,
} from '../../domain';
import type { ModelCatalog } from '../models/ModelCatalog';
import type {
  AccessControl,
  AgentCatalog,
  Logger,
  SessionRepository,
  ShareRepository,
} from '../ports';
import type {
  DelegationOfflineAuthPort,
  DelegationStore,
  DelegationWorkflowTargetResolver,
} from '../ports/DelegationStore';
import type { RunTelemetry } from '../RunTelemetry';
import type { DraftExecutionPlan } from './DraftExecutionPlan';

/** The log of a session, as a draft reads it. */
export type DraftItemReader = Pick<ItemLog, 'read'> & {
  latestUserMessage(
    sessionId: string,
  ): Promise<{ seq: number; text: string } | undefined>;
};

/** What the delegations run on. */
export type DelegationServiceOptions = {
  sessions: SessionRepository;
  items: DraftItemReader;
  shares: ShareRepository;
  access: Pick<
    AccessControl,
    'canReadSession' | 'canAutoApproveDelegation' | 'usableToolsets'
  >;
  agents: AgentCatalog;
  models: Pick<ModelCatalog, 'forAgent'>;
  tools: ToolGateway;
  store: DelegationStore;
  workflowClient: DelegationWorkflowClient;
  offlineAuthPort: DelegationOfflineAuthPort;
  telemetry?: Pick<RunTelemetry, 'offlineAuthDegraded'>;
  targetResolver?: DelegationWorkflowTargetResolver;
  grant?: DelegationGrantConfig;
  offlineAuth?: DelegationOfflineAuthConfig;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  drafter: DraftExecutionPlan;
  maxChainsPerUser: number;
  maxStepsPerChain: DelegationBudgetLimit;
  defaultPlanTtlSeconds: number;
  approvalTimeoutSeconds: number;
  toolCategories: Readonly<Record<string, string>>;
  /** Summaries of the administrator. Each one replaces the summary of its tool. */
  toolSummaries?: Readonly<Record<string, string>>;
  delegationDeny: readonly string[];
  denyEntities: readonly string[];
  /** Workflows that the drafting model gets a description of. */
  workflows?: readonly string[];
  upperBound: PlanUpperBoundTemplate;
  autoApprove: PlanAutoApproveTemplate;
  circuitBreakerMaxBlockedCalls: number;
  autoApproveCooldownHours: number;
  /** The page of a session, without its id, for the way back after sign-in. */
  notificationLinkPath: string;
  /** Per-query timeout (ms) for status queries against Temporal. */
  statusQueryTimeoutMs?: number;
  /** Total wall-clock latency budget (ms) for batch fallback reconciliation. */
  reconcileBudgetMs?: number;
  /** Max concurrent status queries during fallback reconciliation. */
  reconcileConcurrency?: number;
  /** Timeout (ms) for compensating `stopDelegation` when `createRecord` fails. */
  compensationStopTimeoutMs?: number;
};
