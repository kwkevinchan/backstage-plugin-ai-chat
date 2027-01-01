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

import type { TaskDispatchCheck } from './application/asyncTasks/taskDispatch';
import type {
  Clock,
  Extensions,
  IdGenerator,
  ItemLog,
  ModelClient,
  PromptOverrides,
  ReasoningEffort,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type {
  AgentRuntime,
  DelegationWorkflowClient,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  MAX_REFERENCES_PER_MESSAGE,
  type DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { CatalogWorkflowLookup } from './adapters/backstage/resolveWorkflowTarget';
import type { TokenExchanger } from './adapters/tokenExchange/exchange';
import type { WorkflowSignaler } from './adapters/tokenExchange/signal';
import {
  RunTelemetry,
  type DelegationService,
  type DraftExecutionPlanOptions,
  type DraftItemReader,
  type ImageSettings,
  type ModelMetadata,
  type PageContextSettings,
  type ReferenceSettings,
  type RunSettings,
  type Conversations,
  type CrossSessionSettings,
} from './application';
import {
  NoopMetrics,
  NoopNotifier,
  type AccessControl,
  type AgentCatalog,
  type AsyncTaskIndex,
  type AsyncTaskPollLimiter,
  type AsyncTaskRefresher,
  type AttachmentStore,
  type AuditLog,
  type DelegationStore,
  type EntityReader,
  type ExpiredRunNotifier,
  type ExpiredSessionRepository,
  type ExpiredSessionStore,
  type ExternalThreadRepository,
  type Logger,
  type Metrics,
  type ModelCallLimiter,
  type ModelInputRepository,
  type Notifier,
  type QueuedMessageRepository,
  type RunCancelSignal,
  type RunRepository,
  type SessionPreviewReader,
  type SessionRepository,
  type ShareRecipients,
  type ShareRepository,
} from './application/ports';
import type { AsyncTaskSourceConfig } from './config/asyncTaskSource';
import type { TokenExchangeConfig } from './config/tokenExchange';
import {
  DEFAULT_IMAGE_LIMITS,
  DEFAULT_PAGE_SNAPSHOT_SETTINGS,
  type DelegationGrantConfig,
  type DelegationOfflineAuthConfig,
  type LiveShareLimits,
  type PageSnapshotSettings,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
  type ToolOutputRule,
} from './domain';
import { createDelegationService } from './wiring/host/delegation';
import { createModelCatalog } from './wiring/host/models';
import { createRunLoop } from './wiring/host/runLoop';
import { createUseCases } from './wiring/host/useCases';

/** The ports of the host: what the use cases and the supervisor run on. */
export type HostPorts = {
  /** The tools on the other sessions of a user; off when left out. */
  crossSession?: CrossSessionSettings;
  items: ItemLog & SessionPreviewReader & DraftItemReader;
  sessions: SessionRepository;
  runs: RunRepository;
  queue: QueuedMessageRepository;
  agents: AgentCatalog;
  entities: EntityReader;
  attachments: AttachmentStore;
  shares: ShareRepository;
  modelInputs: ModelInputRepository;
  externalThreads?: ExternalThreadRepository;
  agentRuntimes?: ReadonlyMap<string, AgentRuntime>;
  toolOutput?: {
    rules: readonly ToolOutputRule[];
    maxChars: number;
  };
  access: AccessControl;
  tools: ToolGateway;
  model: ModelClient;
  models?: ReadonlyMap<string, ModelClient>;
  modelMetadata?: ReadonlyMap<string, ModelMetadata>;
  rateLimits?: {
    limiter: ModelCallLimiter;
    requestsPerMinute: ReadonlyMap<string, number>;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  };
  /**
   * Retries of a failed request that produced no output yet, by model id.
   * An id that is not here is not retried. That is how a model client from
   * a backend module stays at one attempt.
   */
  maxRetries?: ReadonlyMap<string, number>;
  audit: AuditLog;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  metrics?: Metrics;
  telemetry?: RunTelemetry;
  settings: RunSettings;
  prompts?: PromptOverrides;
  /** The call that names a session; the built-in values when omitted. */
  title?: {
    timeoutMs?: number;
    reasoningEffort?: ReasoningEffort;
    systemPrompt?: string;
    model?: string;
    externalRuntime?: 'truncate' | 'llm';
  };
  queueMaxMessages?: number;
  /** As in the run repository, to tell when a pending approval expires. */
  approvalTimeoutSeconds?: number;
  insertMaxPerRun?: number;
  images?: ImageSettings;
  references?: ReferenceSettings;
  pageSnapshot?: PageSnapshotSettings;
  pageContext?: PageContextSettings;
  heartbeatMs?: number;
  cancelSignal?: RunCancelSignal;
  concurrentRunsLimit?: number;
  notifier?: Notifier;
  expiredRunNotifier?: ExpiredRunNotifier;
  notificationLinkPath?: string;
  extensions?: Extensions;
  retentionDays?: number;
  expiredSessions?: {
    sessions: ExpiredSessionRepository;
    store: ExpiredSessionStore;
  };
  liveShares?: LiveShareLimits;
  /** `aiChat.sharing.signedInUsers`; on when left out. */
  signedInUsers?: { enabled: boolean };
  /**
   * Catalog search and the check on a new named share. Required: a named
   * share is refused when the catalog cannot be reached.
   */
  recipients: ShareRecipients;
  /** The long tasks of every session, for the list across sessions. */
  asyncTaskIndex?: AsyncTaskIndex;
  /** Which tool calls dispatch a long task. Without it, a read indexes none. */
  isTaskDispatch?: TaskDispatchCheck;
  asyncTasks?: {
    refresher?: AsyncTaskRefresher;
    limiter?: AsyncTaskPollLimiter;
    refreshTimeoutMs?: (sourceId: string) => number | undefined;
  };
  dispatch?: {
    sources: readonly AsyncTaskSourceConfig[];
    tokenExchange?: TokenExchangeConfig;
    exchange?: TokenExchanger;
    signaler?: WorkflowSignaler;
  };
  /**
   * External Temporal-backed delegation wiring. Omitted when
   * `aiChat.delegation` is disabled or no `DelegationWorkflowClient` module is
   * installed.
   */
  delegation?: {
    store: DelegationStore;
    workflowClient: DelegationWorkflowClient;
    catalog?: CatalogWorkflowLookup;
    grant?: DelegationGrantConfig;
    offlineAuth?: DelegationOfflineAuthConfig;
    maxChainsPerUser?: number;
    maxStepsPerChain?: DelegationBudgetLimit;
    defaultPlanTtlSeconds?: number;
    approvalTimeoutSeconds?: number;
    toolCategories?: Readonly<Record<string, string>>;
    toolSummaries?: Readonly<Record<string, string>>;
    deny?: readonly string[];
    denyEntities?: readonly string[];
    /** Workflows that the drafting model gets a description of. */
    workflows?: readonly string[];
    upperBound?: PlanUpperBoundTemplate;
    autoApprove?: PlanAutoApproveTemplate;
    circuitBreaker?: {
      maxBlockedCalls: number;
      autoApproveCooldownHours: number;
    };
    /** The call that drafts a plan; the built-in values when omitted. */
    draft?: DraftExecutionPlanOptions;
    fetchImpl?: typeof fetch;
  };
};

/** What `createHost()` returns. */
export type Host = ReturnType<typeof createHost>;

/**
 * Wires the loop of the core, the supervisor and the use cases of the host
 * on the ports. Every tool that is not read-only is audited when it runs
 * (O-02). `plugin.ts` makes the adapters and calls this; so do the tests.
 */
export function createHost(ports: HostPorts) {
  const { sessions, logger } = ports;
  const images: ImageSettings = ports.images ?? {
    ...DEFAULT_IMAGE_LIMITS,
    enabled: false,
  };
  const references: ReferenceSettings = ports.references ?? {
    maxPerMessage: MAX_REFERENCES_PER_MESSAGE,
  };
  const pageSnapshot: PageSnapshotSettings =
    ports.pageSnapshot ?? DEFAULT_PAGE_SNAPSHOT_SETTINGS;
  const settings: RunSettings = {
    ...ports.settings,
    pageSnapshotEnabled: pageSnapshot.enabled,
  };
  const telemetry =
    ports.telemetry ??
    new RunTelemetry(ports.metrics ?? new NoopMetrics(), logger);
  const models = createModelCatalog(ports, telemetry);
  const notifier = ports.notifier ?? new NoopNotifier();
  const notify = (
    sessionId: string,
    activity: Parameters<Notifier['notify']>[0]['activity'],
  ) =>
    sessions.get(sessionId).then(session =>
      notifier.notify({
        ownerRef: session.ownerRef,
        sessionId,
        activity,
      }),
    );

  // The loop offers a tool of the delegations, and the delegations read the
  // tools and the models of the loop.
  const delegationRef: { current?: DelegationService } = {};
  const conversationsRef: { current?: Conversations } = {};
  const loop = createRunLoop({
    ports,
    settings,
    images,
    models,
    telemetry,
    notify,
    delegations: () => delegationRef.current,
    conversations: () => conversationsRef.current,
  });
  delegationRef.current = createDelegationService(ports, models, telemetry);
  const useCases = createUseCases({
    ports,
    loop,
    models,
    settings,
    images,
    references,
    pageSnapshot,
    telemetry,
    notify,
    delegation: delegationRef.current,
  });
  conversationsRef.current = useCases.conversations;

  return {
    supervisor: loop.supervisor,
    models,
    ...(delegationRef.current && { delegation: delegationRef.current }),
    useCases,
  };
}
