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
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { AgentRuntimeDispatcher } from './application/AgentRuntimeDispatcher';
import { ProposeDelegationToolGateway } from './application/delegation/ProposeDelegationToolGateway';
import { ExternalRuntimeRunner } from './application/ExternalRuntimeRunner';
import type { ExternalThreadRepository } from './application/ports';
import type { Principal, ToolOutputRule } from './domain';
import {
  AuditedToolGateway,
  CancelRun,
  CreateSession,
  DecideApproval,
  DelegatedCallEvaluator,
  DelegatedIdentityResolver,
  DelegatedRunExecutor,
  DelegationChainService,
  DelegationGrantService,
  DelegationPlanService,
  DelegationScheduler,
  DeleteAttachment,
  DeleteSession,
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
  PendingActionService,
  PollAsyncTaskWatches,
  ProactiveReportService,
  PurgeExpiredSessions,
  PurgeUnusedAttachments,
  QueueService,
  ReadAsyncTask,
  ReadAttachment,
  ReauthAsyncTask,
  RenewDelegations,
  ResumeRun,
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
  type AsyncTaskStatusCheckResult,
  type AsyncTaskWatchdogSettings,
  type ChainInvalidatedEvent,
  type ImageSettings,
  type ModelMetadata,
  type ProactiveReportServiceOptions,
  type ReferenceSettings,
  type RunSettings,
} from './application';
import {
  MAX_REFERENCES_PER_MESSAGE,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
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
  DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET,
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
  DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
  DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
  DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
  DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS,
  DEFAULT_DELEGATION_PLAN_TTL_SECONDS,
  DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
  DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
} from './delegationConfig';
import type { TokenExchangeConfig } from './tokenExchangeConfig';
import {
  NoopAsyncTaskNotifier,
  NoopDelegationNotifier,
  NoopMetrics,
  NoopNotifier,
  type AccessControl,
  type AsyncTaskNotifier,
  type AsyncTaskPollLimiter,
  type AsyncTaskRefresher,
  type AsyncTaskWatch,
  type AsyncTaskWatchRepository,
  type BackstageUserTokenClient,
  type DelegationCrypto,
  type DelegationNotifier,
  type DelegationOAuthClient,
  type DelegationRepository,
  type DelegationTokenClient,
  type RunCancelSignal,
  type AgentCatalog,
  type AttachmentStore,
  type AuditLog,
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
  type RunRepository,
  type SessionPreviewReader,
  type SessionRepository,
  type ShareRepository,
  type WriteQuota,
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
  /**
   * The catalog, read as the user: a session is bound only to an entity the
   * user can read (SE-02), and the built-in context provider `entity` reads
   * it at every step.
   */
  entities: EntityReader;
  attachments: AttachmentStore;
  shares: ShareRepository;
  /** The records of the model inputs of the steps (D-34). */
  modelInputs: ModelInputRepository;
  /** Stored remote thread pointers for external agent runtimes. */
  externalThreads?: ExternalThreadRepository;
  /** External agent runtimes registered by backend modules. */
  agentRuntimes?: ReadonlyMap<string, AgentRuntime>;
  /** Redaction and truncation rules applied to external tool progress and artifacts. */
  toolOutput?: {
    rules: readonly ToolOutputRule[];
    maxChars: number;
  };
  access: AccessControl;
  tools: ToolGateway;
  /** The client of the model `default` (`aiChat.llm`). */
  model: ModelClient;
  /**
   * The clients of the other models, by id: `aiChat.models` and the clients
   * of modules (X-09). An agent names one with `model`.
   */
  models?: ReadonlyMap<string, ModelClient>;
  /**
   * Optional sanitized metadata for models (`title`, `images`, `reasoning`,
   * `contextWindow`), keyed by model id (including `default`).
   */
  modelMetadata?: ReadonlyMap<string, ModelMetadata>;
  /**
   * The rate limit of the models that have one (`requestsPerMinute`, P-06),
   * shared by the backends through `limiter`. `sleep` waits for the next
   * minute; a timer by default.
   */
  rateLimits?: {
    limiter: ModelCallLimiter;
    requestsPerMinute: ReadonlyMap<string, number>;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  };
  audit: AuditLog;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  /** Where the measurements of the runs go (O-01); nowhere when not given. */
  metrics?: Metrics;
  /** Shared telemetry instance when the caller also measures adapters outside the host. */
  telemetry?: RunTelemetry;
  settings: RunSettings;
  /** Optional overrides for built-in harness prompts and untrusted-data notices (`aiChat.prompts`). */
  prompts?: PromptOverrides;
  /** `aiChat.input.queue.maxMessages`; 5 by default. */
  queueMaxMessages?: number;
  /** `aiChat.input.insert.maxPerRun`; 5 by default. */
  insertMaxPerRun?: number;
  /**
   * The limits on images and whether the model reads them
   * (`aiChat.input.images`, `aiChat.llm.images`). Images are off, with the
   * default limits, when not given.
   */
  images?: ImageSettings;
  /** `aiChat.input.references`; 5 references per message when not given. */
  references?: ReferenceSettings;
  /** `aiChat.input.pageSnapshot`; enabled with 6000 maxChars when not given. */
  pageSnapshot?: PageSnapshotSettings;
  /** How often the supervisor renews the lease of a run; 10 seconds by default. */
  heartbeatMs?: number;
  /**
   * Tells other replicas that a run was asked to stop. Omitted, the supervisor
   * hears a cancel only at the next heartbeat. PostgreSQL passes a
   * `LISTEN` / `NOTIFY` signal; SQLite passes one that does nothing.
   */
  cancelSignal?: RunCancelSignal;
  /**
   * `aiChat.concurrentRunsLimit`: the runs this backend runs at the same
   * time; 0 runs none. No limit when not given.
   */
  concurrentRunsLimit?: number;
  /**
   * Tells the owner when a run starts, waits, completes, or ends without an
   * answer. Defaults to a notifier that does nothing.
   */
  notifier?: Notifier;
  /**
   * Tells the owner when a run ends as `expired`: its lease expired (H-04) or
   * the backend shut down (H-11). Omitted when the Notifications module is
   * not installed.
   */
  expiredRunNotifier?: ExpiredRunNotifier;
  /**
   * Tells the owner when a dispatched async task reaches a terminal status.
   * Omitted when the Notifications module is not installed.
   */
  asyncTaskNotifier?: AsyncTaskNotifier;
  /**
   * `aiChat.notifications.linkPath`: the path of the chat page that the link
   * of a notice opens. `/ai-chat` when not given.
   */
  notificationLinkPath?: string;
  /**
   * Registrations from backend modules. The loop calls the hooks before and
   * after the steps; the supervisor and `CancelRun` call `onRunEnd`. Omitted
   * means nothing was registered.
   */
  extensions?: Extensions;
  /**
   * `aiChat.retention.days`. Sessions last changed longer ago than this are
   * deleted. 0 keeps every session. Defaults to 90.
   */
  retentionDays?: number;
  /**
   * Where a session goes before the retention deletes it, and the list of
   * those sessions (`aiChat.retention.expired`, SE-07). Without it an
   * expired session is deleted and nothing is kept.
   */
  expiredSessions?: {
    sessions: ExpiredSessionRepository;
    store: ExpiredSessionStore;
  };
  /** `aiChat.sharing.live`; on, 24 hours, at most 72 when not given. */
  liveShares?: LiveShareLimits;
  /**
   * Status reads for long-running tasks. Without a refresher the status
   * route returns the snapshot stored in the session.
   */
  asyncTasks?: {
    refresher?: AsyncTaskRefresher;
    limiter?: AsyncTaskPollLimiter;
    refreshTimeoutMs?: (sourceId: string) => number | undefined;
    watchdog?: {
      watches: AsyncTaskWatchRepository;
      checkStatus: (
        watch: AsyncTaskWatch,
        signal: AbortSignal,
      ) => Promise<AsyncTaskStatus | AsyncTaskStatusCheckResult | undefined>;
      beginTick?: () => void;
      settings?: Partial<AsyncTaskWatchdogSettings>;
    };
  };
  /**
   * Tells the owner when a delegation grant expires or fails background
   * renewal. Omitted when the Notifications module is not installed.
   */
  delegationNotifier?: DelegationNotifier;
  /**
   * Sources used for direct start, auto approval and re-login. Token exchange
   * is optional and off when `tokenExchange` is missing or disabled.
   */
  dispatch?: {
    sources: readonly AsyncTaskSourceConfig[];
    tokenExchange?: TokenExchangeConfig;
    exchange?: TokenExchanger;
    signaler?: WorkflowSignaler;
  };
  /**
   * Delegated-run grant persistence, encryption, token exchange, and renewal.
   * Omitted when `aiChat.delegation` is disabled or inactive.
   */
  delegation?: {
    repository: DelegationRepository;
    crypto: DelegationCrypto;
    tokenClient: DelegationTokenClient;
    backstageTokenClient: BackstageUserTokenClient;
    maxChainsPerUser?: number;
    maxDepth: number;
    maxStepsPerChain?: number;
    defaultPlanTtlSeconds?: number;
    renewBeforeIdleSeconds: number;
    backstageTokenBufferSeconds: number;
    subDelegation?: {
      client?: DelegationOAuthClient;
      scopes: readonly string[];
    };
    toolCategories?: Readonly<Record<string, string>>;
    deny?: readonly string[];
    upperBound?: PlanUpperBoundTemplate;
    autoApprove?: PlanAutoApproveTemplate;
    circuitBreaker?: {
      maxBlockedCalls: number;
      autoApproveCooldownHours: number;
    };
    pendingActionTtlSeconds?: number;
    /**
     * Proactive reports of asynchronous tasks. Needs the watchdog; absent or
     * disabled issues no proactive grant.
     */
    proactiveReport?: {
      enabled: boolean;
      ssoSessionMaxSeconds: number;
      watchMaxAgeSeconds: number;
      rebuildStatusInput?: ProactiveReportServiceOptions['rebuildStatusInput'];
    };
    writeQuota?: { quota: WriteQuota; perMinute: number };
    resolveDelegatedPrincipal?: (
      delegationId: string,
      signal?: AbortSignal,
    ) => Promise<Principal>;
    onChainInvalidated?: (event: ChainInvalidatedEvent) => Promise<void> | void;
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
    settings,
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
  const planServiceRef: { current?: DelegationPlanService } = {};
  const advanceHarness = new AdvanceRun({
    items: loopItems,
    tools: new AuditedToolGateway(
      ports.delegation
        ? new ProposeDelegationToolGateway({
            inner: ports.tools,
            plans: () => planServiceRef.current,
            dispatchAuth,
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
  // The supervisor calls `afterRun` for the queue, and the queue starts runs
  // on the supervisor: the function is set once both exist.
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
  });
  const baseRunEnded = createRunEnded({
    hooks: ports.extensions?.hooks?.onRunEnd ?? [],
    logger,
    telemetry,
  });
  const onUserRunEnded: { current?: (sessionId: string) => void } = {};
  const runEnded = Object.assign(
    (info: Parameters<typeof baseRunEnded>[0]) => {
      baseRunEnded(info);
      if (info.run.runKind === undefined || info.run.runKind === 'user') {
        onUserRunEnded.current?.(info.run.sessionId);
      }
    },
    { drain: baseRunEnded.drain.bind(baseRunEnded) },
  );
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
    nameSession: info =>
      info.run.runKind === undefined || info.run.runKind === 'user'
        ? nameSession.execute(info)
        : Promise.resolve(),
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
    agents,
    runtimes: ports.agentRuntimes,
    startNext,
    logger,
  });
  const delegationLinkPath =
    ports.notificationLinkPath ?? DEFAULT_NOTIFICATION_LINK_PATH;
  const delegationServices = ports.delegation
    ? (() => {
        const cfg = ports.delegation;
        const delegationNotifier =
          ports.delegationNotifier ?? new NoopDelegationNotifier();
        const getSessionTitle = async (sessionId: string) =>
          (await sessions.get(sessionId))?.title;
        const executorRef: { current?: DelegatedRunExecutor } = {};
        const schedulerRef: { current?: DelegationScheduler } = {};
        const cancelDelegatedRun = async (runId: string) => {
          await runs.requestCancel(runId);
          supervisor.cancel(runId);
          if (ports.cancelSignal) {
            try {
              await ports.cancelSignal.notify(runId);
            } catch (error) {
              logger.warn('Could not announce delegated run cancellation', {
                runId,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        };
        const handleChainInvalidated = async (event: ChainInvalidatedEvent) => {
          try {
            await cfg.onChainInvalidated?.(event);
          } catch (error) {
            logger.warn('onChainInvalidated callback failed', {
              chainId: event.chainId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
          try {
            const delegations = await cfg.repository.listDelegationsByChain(
              event.chainId,
            );
            const delegationIds = new Set(delegations.map(d => d.id));
            for (const del of delegations) {
              if (!del.childSessionId) continue;
              const active = await runs.findActive(del.childSessionId);
              if (active) {
                await cancelDelegatedRun(active.id);
              }
            }
            const mainActive = await runs.findActive(event.rootSessionId);
            if (
              mainActive &&
              mainActive.delegationId &&
              delegationIds.has(mainActive.delegationId)
            ) {
              await cancelDelegatedRun(mainActive.id);
            }
          } catch (error) {
            logger.warn('Failed to cancel active runs for invalidated chain', {
              chainId: event.chainId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
          void schedulerRef.current
            ?.promoteForOwner(event.ownerRef)
            .catch(error => {
              logger.warn(
                'Failed to promote queued chains after invalidation',
                {
                  ownerRef: event.ownerRef,
                  error: error instanceof Error ? error.message : String(error),
                },
              );
            });
        };
        const identityResolver = new DelegatedIdentityResolver({
          delegations: cfg.repository,
          crypto: cfg.crypto,
          tokenClient: cfg.tokenClient,
          backstageTokenClient: cfg.backstageTokenClient,
          audit,
          notifier: delegationNotifier,
          clock,
          logger,
          renewBeforeIdleSeconds: cfg.renewBeforeIdleSeconds,
          backstageTokenBufferSeconds: cfg.backstageTokenBufferSeconds,
          notificationLinkPath: delegationLinkPath,
          ...(cfg.subDelegation?.client && {
            subDelegationClient: cfg.subDelegation.client,
          }),
          getSessionTitle,
          onChainInvalidated: handleChainInvalidated,
        });
        const grants = new DelegationGrantService({
          delegations: cfg.repository,
          crypto: cfg.crypto,
          tokenClient: cfg.tokenClient,
          identityResolver,
          audit,
          clock,
          ids: ports.ids,
          logger,
          maxDepth: cfg.maxDepth,
          renewBeforeIdleSeconds: cfg.renewBeforeIdleSeconds,
          ...(cfg.subDelegation && { subDelegation: cfg.subDelegation }),
          onChainInvalidated: handleChainInvalidated,
        });
        identityResolver.setRevokeHelper(
          grants.revokeKeycloakIfUnshared.bind(grants),
        );
        const renew = new RenewDelegations({
          delegations: cfg.repository,
          crypto: cfg.crypto,
          tokenClient: cfg.tokenClient,
          identityResolver,
          grants,
          audit,
          notifier: delegationNotifier,
          clock,
          logger,
          renewBeforeIdleSeconds: cfg.renewBeforeIdleSeconds,
          notificationLinkPath: delegationLinkPath,
          ...(cfg.subDelegation?.client && {
            subDelegationClient: cfg.subDelegation.client,
          }),
          getSessionTitle,
          onChainInvalidated: handleChainInvalidated,
        });
        const maxStepsPerChain =
          cfg.maxStepsPerChain ?? DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN;
        const defaultPlanTtlSeconds =
          cfg.defaultPlanTtlSeconds ?? DEFAULT_DELEGATION_PLAN_TTL_SECONDS;
        const toolCategories = cfg.toolCategories ?? {};
        const delegationDeny = cfg.deny ?? [];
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
        const circuitBreakerMaxBlockedCalls =
          cfg.circuitBreaker?.maxBlockedCalls ??
          DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS;
        const autoApproveCooldownHours =
          cfg.circuitBreaker?.autoApproveCooldownHours ??
          DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS;
        const pendingActionTtlSeconds =
          cfg.pendingActionTtlSeconds ??
          DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS;
        const maxChainsPerUser =
          cfg.maxChainsPerUser ?? DEFAULT_DELEGATION_MAX_CHAINS_PER_USER;
        const plans = new DelegationPlanService({
          sessions,
          items,
          shares,
          access,
          agents,
          models,
          tools: ports.tools,
          delegations: cfg.repository,
          crypto: cfg.crypto,
          grants,
          clock,
          ids: ports.ids,
          maxStepsPerChain,
          maxChainsPerUser,
          defaultPlanTtlSeconds,
          onChainActivated: info => {
            if (!executorRef.current) return;
            void executorRef.current
              .runChildDelegation(info.delegationId)
              .catch(error => {
                logger.warn('Failed to dispatch activated delegation', {
                  chainId: info.chainId,
                  delegationId: info.delegationId,
                  error: error instanceof Error ? error.message : String(error),
                });
              });
          },
          toolCategories,
          delegationDeny,
          upperBound,
          autoApprove,
          circuitBreakerMaxBlockedCalls,
          autoApproveCooldownHours,
        });
        const callEvaluator = new DelegatedCallEvaluator({
          delegations: cfg.repository,
          audit,
          clock,
          ids: ports.ids,
          logger,
          delegationDeny,
          pendingActionTtlSeconds,
          ...(cfg.writeQuota && { writeQuota: cfg.writeQuota }),
          identityResolver,
          grants,
          onChainInvalidated: handleChainInvalidated,
        });
        const pendingActions = new PendingActionService({
          sessions,
          shares,
          access,
          agents,
          tools: ports.tools,
          delegations: cfg.repository,
          audit,
          clock,
          logger,
          delegationDeny,
          ...(ports.toolOutput && { toolOutputRules: ports.toolOutput.rules }),
        });
        const executor = cfg.resolveDelegatedPrincipal
          ? new DelegatedRunExecutor({
              sessions,
              runs,
              items,
              supervisor,
              agents,
              models,
              settings,
              delegations: cfg.repository,
              evaluator: callEvaluator,
              grants,
              resolveDelegatedPrincipal: cfg.resolveDelegatedPrincipal,
              audit,
              clock,
              logger,
              maxDepth: cfg.maxDepth,
              maxStepsPerChain,
              onChainEnded: ownerRef => {
                void schedulerRef.current
                  ?.promoteForOwner(ownerRef)
                  .catch(error => {
                    logger.warn('Failed to promote queued delegation chains', {
                      ownerRef,
                      error:
                        error instanceof Error ? error.message : String(error),
                    });
                  });
              },
              onRedispatched: (chainId, delegationId) => {
                void executorRef.current
                  ?.runChildDelegation(delegationId)
                  .catch(error => {
                    logger.warn('Failed to dispatch redispatched delegation', {
                      chainId,
                      delegationId,
                      error:
                        error instanceof Error ? error.message : String(error),
                    });
                  });
              },
            })
          : undefined;
        executorRef.current = executor;
        const scheduler = executor
          ? new DelegationScheduler({
              delegations: cfg.repository,
              executor,
              grants,
              notifier: delegationNotifier,
              clock,
              logger,
              maxChainsPerUser,
              notificationLinkPath: delegationLinkPath,
            })
          : undefined;
        schedulerRef.current = scheduler;
        if (scheduler) {
          onUserRunEnded.current = sessionId => {
            void scheduler
              .dispatchPendingReportsForSession(sessionId)
              .catch(error => {
                logger.warn(
                  'Failed to dispatch pending delegation reports after run end',
                  {
                    sessionId,
                    error:
                      error instanceof Error ? error.message : String(error),
                  },
                );
              });
          };
        }
        const proactive =
          scheduler && cfg.proactiveReport?.enabled
            ? new ProactiveReportService({
                delegations: cfg.repository,
                grants,
                dispatchReports: sessionId =>
                  scheduler.dispatchPendingReportsForSession(sessionId),
                ...(cfg.proactiveReport.rebuildStatusInput && {
                  rebuildStatusInput: cfg.proactiveReport.rebuildStatusInput,
                }),
                clock,
                logger,
                circuitBreakerLimit: circuitBreakerMaxBlockedCalls,
                ssoSessionMaxSeconds: cfg.proactiveReport.ssoSessionMaxSeconds,
                watchMaxAgeSeconds: cfg.proactiveReport.watchMaxAgeSeconds,
              })
            : undefined;
        const chains = new DelegationChainService({
          sessions,
          runs,
          access,
          delegations: cfg.repository,
          grants,
          supervisor,
          cancelSignal: ports.cancelSignal,
          clock,
          logger,
          onChainStopped: ownerRef => {
            void schedulerRef.current
              ?.promoteForOwner(ownerRef)
              .catch(error => {
                logger.warn('Failed to promote queued chains after stop', {
                  ownerRef,
                  error: error instanceof Error ? error.message : String(error),
                });
              });
          },
        });
        planServiceRef.current = plans;
        return {
          identityResolver,
          grants,
          renew,
          plans,
          callEvaluator,
          pendingActions,
          chains,
          ...(executor && { executor }),
          ...(scheduler && { scheduler }),
          ...(proactive && { proactive }),
        };
      })()
    : undefined;
  return {
    supervisor,
    models,
    ...(delegationServices && { delegation: delegationServices }),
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
        delegationEnabled: Boolean(delegationServices),
      }),
      deleteSession: new DeleteSession({ sessions, access, runs }),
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
        audit,
        runtimes: ports.agentRuntimes,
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
      ...(ports.asyncTasks?.watchdog && {
        pollAsyncTaskWatches: new PollAsyncTaskWatches({
          watches: ports.asyncTasks.watchdog.watches,
          items,
          sessions,
          checkStatus: ports.asyncTasks.watchdog.checkStatus,
          beginTick: ports.asyncTasks.watchdog.beginTick,
          notifier: ports.notifier ?? new NoopNotifier(),
          asyncTaskNotifier:
            ports.asyncTaskNotifier ?? new NoopAsyncTaskNotifier(),
          audit,
          clock,
          logger,
          linkPath: ports.notificationLinkPath,
          statusTimeoutMs: ports.asyncTasks.refreshTimeoutMs,
          settings: ports.asyncTasks.watchdog.settings,
          ...(delegationServices?.proactive && {
            onTerminal: async watch => {
              await delegationServices.proactive?.onTaskTerminal({
                sessionId: watch.sessionId,
                taskId: watch.taskId,
                ids: watch.ids,
              });
            },
            onUnreported: async watch => {
              await delegationServices.proactive?.discard({
                sessionId: watch.sessionId,
                taskId: watch.taskId,
                reason: 'task_already_reported',
              });
            },
          }),
        }),
      }),
      ...(delegationServices && {
        renewDelegations: delegationServices.renew,
        delegationPlans: delegationServices.plans,
        pendingActions: delegationServices.pendingActions,
        delegationChains: delegationServices.chains,
        ...(delegationServices.scheduler && {
          dispatchDelegations: {
            execute: (signal?: AbortSignal) =>
              delegationServices.scheduler!.tick(signal),
          },
        }),
      }),
    },
  };
}
