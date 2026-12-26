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
  AdvanceRun,
  emptyExtensions,
  type Clock,
  type Extensions,
  type IdGenerator,
  type ItemLog,
  type ModelClient,
  type PromptOverrides,
  type ReasoningEffort,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type {
  AgentRuntime,
  DelegationWorkflowClient,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  MAX_REFERENCES_PER_MESSAGE,
  type DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { AgentRuntimeDispatcher } from './application/AgentRuntimeDispatcher';
import { ExternalRuntimeRunner } from './application/ExternalRuntimeRunner';
import type {
  ExternalThreadRepository,
  ShareRecipients,
} from './application/ports';
import type { ToolOutputRule } from './domain';
import {
  AuditedToolGateway,
  CancelRun,
  CreateSession,
  DecideApproval,
  DelegationService,
  DeleteAttachment,
  DeleteSession,
  DraftExecutionPlan,
  ExpireStaleRuns,
  FollowSession,
  ForkExpiredSession,
  ForkSession,
  GetExpiredSession,
  GetSession,
  InsertMessage,
  ListExpiredSessions,
  ListModelInputs,
  ListSessions,
  ListSessionTools,
  ListToolsets,
  NameSession,
  ProposeDelegationToolGateway,
  PurgeExpiredSessions,
  PurgeUnusedAttachments,
  QueueService,
  ReadAsyncTask,
  ReadAttachment,
  ReauthAsyncTask,
  ResumeRun,
  RetryRun,
  RunSupervisor,
  RunTelemetry,
  SendMessage,
  ShareService,
  StartAsyncTask,
  StartNextQueued,
  UpdateSession,
  UploadAttachment,
  createAfterRun,
  createNotifyExpired,
  createRunEnded,
  DEFAULT_MODEL_ID,
  DEFAULT_NOTIFICATION_LINK_PATH,
  HostModelClient,
  ModelCatalog,
  type AfterRun,
  type DraftExecutionPlanOptions,
  type ImageSettings,
  type ModelMetadata,
  type PageContextSettings,
  type ReferenceSettings,
  type RunSettings,
} from './application';
import {
  createCatalogWorkflowTargetResolver,
  type CatalogWorkflowLookup,
} from './adapters/backstage/resolveWorkflowTarget';
import { DefaultDelegationOfflineAuthAdapter } from './adapters/delegation/OfflineOAuthAdapter';
import {
  stripEnvelopeKeys,
  stripGrantKey,
  stripTicketKey,
  ticketKeyOf,
} from './adapters/asyncTasks/envelope';
import { AutoApproveItemLog } from './adapters/asyncTasks/autoApproveItemLog';
import { dispatchAuth } from './adapters/tokenExchange/context';
import type { TokenExchanger } from './adapters/tokenExchange/exchange';
import { encryptTicket } from './adapters/tokenExchange/jwe';
import type { WorkflowSignaler } from './adapters/tokenExchange/signal';
import type { AsyncTaskSourceConfig } from './asyncTasksConfig';
import {
  DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS,
  DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET,
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
  DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
  DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
  DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
  DEFAULT_DELEGATION_PLAN_TTL_SECONDS,
  DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
  DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
  type DelegationGrantConfig,
  type DelegationOfflineAuthConfig,
} from './delegationConfig';
import type { TokenExchangeConfig } from './tokenExchangeConfig';
import {
  NoopMetrics,
  NoopNotifier,
  type AccessControl,
  type AgentCatalog,
  type AsyncTaskPollLimiter,
  type AsyncTaskRefresher,
  type AttachmentStore,
  type AuditLog,
  type DelegationStore,
  type EntityReader,
  type ExpiredRunNotifier,
  type ExpiredSessionRepository,
  type ExpiredSessionStore,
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
  type ShareRepository,
} from './application/ports';
import {
  DEFAULT_IMAGE_LIMITS,
  DEFAULT_INSERT_MAX_PER_RUN,
  DEFAULT_LIVE_SHARE_LIMITS,
  DEFAULT_PAGE_SNAPSHOT_SETTINGS,
  DEFAULT_QUEUE_MAX_MESSAGES,
  DEFAULT_RETENTION_DAYS,
  type LiveShareLimits,
  type PageSnapshotSettings,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
} from './domain';

/** The ports of the host: what the use cases and the supervisor run on. */
export type HostPorts = {
  items: ItemLog & SessionPreviewReader;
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
  };
  queueMaxMessages?: number;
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

/**
 * Wires the loop of the core, the supervisor and the use cases of the host
 * on the ports. Every tool that is not read-only is audited when it runs
 * (O-02). `plugin.ts` makes the adapters and calls this; so do the tests.
 */
export function createHost(ports: HostPorts) {
  const {
    items,
    sessions,
    runs,
    queue,
    agents,
    audit,
    clock,
    logger,
    attachments,
    shares,
    access,
    entities,
  } = ports;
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
  const extensions = ports.extensions ?? emptyExtensions();
  const live = ports.liveShares ?? DEFAULT_LIVE_SHARE_LIMITS;
  if (ports.models?.has(DEFAULT_MODEL_ID)) {
    throw new Error(`The model ${DEFAULT_MODEL_ID} is the one of \`model\``);
  }
  const rateLimits = ports.rateLimits;
  const telemetry =
    ports.telemetry ??
    new RunTelemetry(ports.metrics ?? new NoopMetrics(), logger);
  const models = new ModelCatalog(
    new Map(
      [
        [DEFAULT_MODEL_ID, ports.model] as const,
        ...(ports.models ?? new Map<string, ModelClient>()),
      ].map(([modelId, client]) => {
        const perMinute = rateLimits?.requestsPerMinute.get(modelId);
        return [
          modelId,
          new HostModelClient(client, {
            modelId,
            attachments,
            clock,
            maxRetries: ports.maxRetries?.get(modelId) ?? 0,
            ...(rateLimits &&
              perMinute !== undefined && {
                rate: { limiter: rateLimits.limiter, perMinute },
              }),
            ...(rateLimits?.sleep && { sleep: rateLimits.sleep }),
            telemetry,
          }),
        ];
      }),
    ),
    ports.modelMetadata,
  );
  const dispatchSources = ports.dispatch?.sources ?? [];
  const loopItems = dispatchSources.some(source => source.allowAutoApprove)
    ? new AutoApproveItemLog({
        inner: items,
        sessions,
        sources: dispatchSources,
        policy: () => agents.policy(),
        logger,
      })
    : items;

  const delegationServiceRef: { current?: DelegationService } = {};
  const advanceHarness = new AdvanceRun({
    items: loopItems,
    tools: new AuditedToolGateway(
      ports.delegation
        ? new ProposeDelegationToolGateway({
            inner: ports.tools,
            delegations: () => delegationServiceRef.current,
            dispatchAuth,
            logger,
          })
        : ports.tools,
      audit,
      logger,
    ),
    run: runs,
    clock,
    ids: ports.ids,
    extensions,
    observer: telemetry,
    modelInputs: ports.modelInputs,
    ...(ports.prompts !== undefined && { prompts: ports.prompts }),
  });
  const advance =
    ports.agentRuntimes && ports.agentRuntimes.size > 0 && ports.externalThreads
      ? new AgentRuntimeDispatcher({
          harness: advanceHarness,
          external: new ExternalRuntimeRunner({
            runtimes: ports.agentRuntimes,
            items,
            externalThreads: ports.externalThreads,
            attachments,
            entities,
            ...(rateLimits && {
              modelLimiter: {
                limiter: rateLimits.limiter,
                requestsPerMinute:
                  rateLimits.requestsPerMinute.get(DEFAULT_MODEL_ID),
              },
            }),
            ...(ports.toolOutput && { toolOutput: ports.toolOutput }),
            clock,
            ids: ports.ids,
            logger,
          }),
        })
      : advanceHarness;
  const afterRun: { current?: AfterRun } = {};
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
  const nameSession = new NameSession({
    sessions,
    runs,
    items,
    agents,
    models,
    logger,
    clock,
    telemetry,
    ...ports.title,
  });
  const runEnded = createRunEnded({
    hooks: ports.extensions?.hooks?.onRunEnd ?? [],
    logger,
    telemetry,
  });
  const notifyExpired =
    ports.expiredRunNotifier &&
    createNotifyExpired({
      notifier: ports.expiredRunNotifier,
      logger,
      linkPath: ports.notificationLinkPath,
      telemetry,
    });
  const supervisor = new RunSupervisor({
    advance,
    runs,
    logger,
    runEnded,
    heartbeatMs: ports.heartbeatMs,
    afterRun: info => afterRun.current!(info),
    notify,
    nameSession: info => nameSession.execute(info),
    notifyExpired,
    sessions,
    concurrentRunsLimit: ports.concurrentRunsLimit,
    telemetry,
    cancelSignal: ports.cancelSignal,
    dispatchAuth,
  });
  const startNext = new StartNextQueued({
    sessions,
    access,
    runs,
    queue,
    supervisor,
    agents,
    models,
    audit,
    clock,
    settings,
    notify,
    logger,
  });
  afterRun.current = createAfterRun({
    queue,
    startNext,
    supervisor,
    clock,
    settings,
    logger,
  });
  const getExpiredSession = new GetExpiredSession({
    access,
    expired: ports.expiredSessions,
  });
  const shareService = new ShareService({
    sessions,
    access,
    shares,
    items,
    audit,
    clock,
    ids: ports.ids,
    live,
    signedInUsers: ports.signedInUsers ?? { enabled: true },
    recipients: ports.recipients,
  });
  const queueService = new QueueService({
    sessions,
    shares,
    access,
    queue,
    runs,
    maxMessages: ports.queueMaxMessages ?? DEFAULT_QUEUE_MAX_MESSAGES,
    maxInsertsPerRun: ports.insertMaxPerRun ?? DEFAULT_INSERT_MAX_PER_RUN,
    maxImageBytesPerInput: images.maxBytesPerInput,
    attachments,
    images,
    entities,
    references,
    pageSnapshot,
    pageContext: ports.pageContext,
    tools: ports.tools,
    agents,
    runtimes: ports.agentRuntimes,
    startNext,
    logger,
  });

  const delegationLinkPath =
    ports.notificationLinkPath ?? DEFAULT_NOTIFICATION_LINK_PATH;
  const delegationService = ports.delegation
    ? (() => {
        const cfg = ports.delegation;
        const maxStepsPerChain =
          cfg.maxStepsPerChain ?? DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN;
        const defaultPlanTtlSeconds =
          cfg.defaultPlanTtlSeconds ?? DEFAULT_DELEGATION_PLAN_TTL_SECONDS;
        const approvalTimeoutSeconds =
          cfg.approvalTimeoutSeconds ??
          DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS;
        const upperBound: PlanUpperBoundTemplate = cfg.upperBound ?? {
          allowedTools: ['*'],
          directWriteTools: [],
          maxPlanTtlSeconds:
            DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
          budget: { ...DEFAULT_DELEGATION_UPPER_BOUND_BUDGET },
        };
        const autoApprove: PlanAutoApproveTemplate = cfg.autoApprove ?? {
          allowedTools: [],
          directWriteTools: [],
          maxPlanTtlSeconds:
            DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
          maxBudget: { ...DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET },
        };
        const service = new DelegationService({
          sessions,
          items,
          shares,
          access,
          agents,
          models,
          tools: ports.tools,
          store: cfg.store,
          workflowClient: cfg.workflowClient,
          offlineAuthPort: new DefaultDelegationOfflineAuthAdapter(
            cfg.fetchImpl,
          ),
          ...(cfg.catalog
            ? {
                targetResolver: createCatalogWorkflowTargetResolver(
                  cfg.catalog,
                ),
              }
            : {}),
          ...(cfg.grant ? { grant: cfg.grant } : {}),
          ...(cfg.offlineAuth ? { offlineAuth: cfg.offlineAuth } : {}),
          clock,
          ids: ports.ids,
          logger,
          drafter: new DraftExecutionPlan({ logger, ...cfg.draft }),
          maxChainsPerUser:
            cfg.maxChainsPerUser ?? DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
          maxStepsPerChain,
          defaultPlanTtlSeconds,
          approvalTimeoutSeconds,
          toolCategories: cfg.toolCategories ?? {},
          toolSummaries: cfg.toolSummaries,
          delegationDeny: cfg.deny ?? [],
          denyEntities: cfg.denyEntities ?? [],
          workflows: cfg.workflows ?? [],
          upperBound,
          autoApprove,
          circuitBreakerMaxBlockedCalls:
            cfg.circuitBreaker?.maxBlockedCalls ??
            DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
          autoApproveCooldownHours:
            cfg.circuitBreaker?.autoApproveCooldownHours ??
            DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
          notificationLinkPath: delegationLinkPath,
        });
        delegationServiceRef.current = service;
        return service;
      })()
    : undefined;

  return {
    supervisor,
    models,
    ...(delegationService && { delegation: delegationService }),
    useCases: {
      createSession: new CreateSession({
        sessions,
        agents,
        entities,
        access,
        models,
      }),
      startAsyncTask: new StartAsyncTask({
        sessions,
        access,
        runs,
        items,
        tools: ports.tools,
        agents,
        sources: dispatchSources,
        dispatchAuth,
        cleanInput: (source, input) =>
          stripTicketKey(
            stripGrantKey(
              stripEnvelopeKeys(
                input,
                source.envelopeKey,
                source.argumentsPointer,
              ),
              source.grantKey,
              source.argumentsPointer,
            ),
            ticketKeyOf(source.envelopeKey),
            source.argumentsPointer,
          ),
        clock,
        ids: ports.ids,
        logger,
        settings,
        supervisor,
      }),
      reauthAsyncTask: new ReauthAsyncTask({
        sessions,
        access,
        items,
        dispatchAuth,
        tokenExchange: ports.dispatch?.tokenExchange,
        exchange: ports.dispatch?.exchange,
        signaler: ports.dispatch?.signaler,
        encrypt: (claims, key) => encryptTicket(claims, Buffer.from(key)),
        clock,
        logger,
      }),
      readAsyncTask: new ReadAsyncTask({
        sessions,
        shares,
        access,
        items,
        clock,
        refresher: ports.asyncTasks?.refresher,
        limiter: ports.asyncTasks?.limiter,
        refreshTimeoutMs: ports.asyncTasks?.refreshTimeoutMs,
      }),
      getSession: new GetSession({
        sessions,
        runs,
        items,
        queue,
        shares,
        access,
        clock,
        ...(delegationService && {
          reconcileDelegationReports: input =>
            delegationService.reconcileFallbackReports(input),
        }),
      }),
      listSessions: new ListSessions({ sessions, access, runs, items }),
      updateSession: new UpdateSession({
        sessions,
        runs,
        agents,
        access,
        models,
        notify,
        logger,
        runEnded,
        delegationEnabled: Boolean(delegationService),
      }),
      deleteSession: new DeleteSession({
        sessions,
        access,
        runs,
        ...(delegationService && {
          hasActiveDelegation: sessionId =>
            delegationService.hasActiveDelegation(sessionId),
        }),
      }),
      sendMessage: new SendMessage({
        sessions,
        access,
        runs,
        items,
        supervisor,
        agents,
        models,
        clock,
        settings,
        attachments,
        images,
        entities,
        references,
        pageSnapshot,
        pageContext: ports.pageContext,
        tools: ports.tools,
        audit,
        runtimes: ports.agentRuntimes,
        notify,
        logger,
      }),
      retryRun: new RetryRun({
        sessions,
        access,
        runs,
        items,
        supervisor,
        agents,
        models,
        clock,
        settings,
        audit,
        notify,
        logger,
      }),
      decideApproval: new DecideApproval({
        sessions,
        access,
        runs,
        items,
        supervisor,
        agents,
        models,
        audit,
        clock,
        settings,
        pageSnapshot,
        notify,
        logger,
        runEnded,
      }),
      resumeRun: new ResumeRun({
        sessions,
        access,
        runs,
        items,
        supervisor,
        agents,
        models,
        clock,
        settings,
        notify,
        logger,
        runEnded,
      }),
      cancelRun: new CancelRun({
        sessions,
        runs,
        shares,
        access,
        supervisor,
        audit,
        notify,
        logger,
        runEnded,
        cancelSignal: ports.cancelSignal,
      }),
      insertMessage: new InsertMessage({
        sessions,
        access,
        items,
        runs,
        attachments,
        images,
        entities,
        references,
        pageSnapshot,
        pageContext: ports.pageContext,
        tools: ports.tools,
        agents,
        runtimes: ports.agentRuntimes,
        logger,
      }),
      insertQueuedMessage: {
        execute: queueService.insert.bind(queueService),
      },
      queueMessage: { execute: queueService.queue.bind(queueService) },
      updateQueuedMessage: {
        execute: queueService.update.bind(queueService),
      },
      deleteQueuedMessage: {
        execute: queueService.remove.bind(queueService),
      },
      reorderQueue: { execute: queueService.reorder.bind(queueService) },
      listQueue: { execute: queueService.list.bind(queueService) },
      listModelInputs: new ListModelInputs({
        sessions,
        shares,
        access,
        runs,
        items,
        modelInputs: ports.modelInputs,
        ...(ports.prompts !== undefined && { prompts: ports.prompts }),
      }),
      resumeQueue: { execute: queueService.resume.bind(queueService) },
      followSession: new FollowSession({
        sessions,
        runs,
        items,
        supervisor,
        shares,
        access,
        clock,
        logger,
      }),
      listShares: { execute: shareService.list.bind(shareService) },
      searchShareRecipients: {
        execute: shareService.searchRecipients.bind(shareService),
      },
      shareSession: { execute: shareService.share.bind(shareService) },
      updateShare: { execute: shareService.update.bind(shareService) },
      revokeShare: { execute: shareService.revoke.bind(shareService) },
      forkSession: new ForkSession({
        sessions,
        items,
        attachments,
        shares,
        access,
        agents,
        entities,
        audit,
        clock,
        ids: ports.ids,
      }),
      listToolsets: new ListToolsets({ agents, access }),
      listSessionTools: new ListSessionTools({
        sessions,
        access,
        tools: ports.tools,
        agents,
        models,
        ...(ports.settings.toolLoading !== undefined && {
          toolLoading: ports.settings.toolLoading,
        }),
        pageSnapshot,
        skills: extensions.skills,
        skillProviders: extensions.skillProviders,
      }),
      uploadAttachment: new UploadAttachment({
        sessions,
        access,
        attachments,
        images,
        agents,
        models,
        runtimes: ports.agentRuntimes,
      }),
      readAttachment: new ReadAttachment({
        sessions,
        attachments,
        shares,
        access,
        items,
        clock,
      }),
      deleteAttachment: new DeleteAttachment({
        sessions,
        access,
        attachments,
        audit,
      }),
      purgeUnusedAttachments: new PurgeUnusedAttachments({
        attachments,
        clock,
      }),
      purgeExpiredSessions: new PurgeExpiredSessions({
        sessions,
        clock,
        retentionDays: ports.retentionDays ?? DEFAULT_RETENTION_DAYS,
        ...(ports.expiredSessions && {
          expired: { store: ports.expiredSessions.store, audit },
        }),
        telemetry,
      }),
      listExpiredSessions: new ListExpiredSessions({
        access,
        expired: ports.expiredSessions,
      }),
      getExpiredSession,
      forkExpiredSession: new ForkExpiredSession({
        getExpiredSession,
        sessions,
        access,
        agents,
        entities,
        audit,
        ids: ports.ids,
      }),
      expireStaleRuns: new ExpireStaleRuns({
        runs,
        logger,
        notify,
        sessions,
        runEnded,
        notifyExpired,
        audit,
      }),
      ...(delegationService && {
        delegations: delegationService,
      }),
    },
  };
}
