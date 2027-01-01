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
  ActionsService,
  ActionsServiceAction,
} from '@backstage/backend-plugin-api/alpha';
import type { BackstageCredentials } from '@backstage/backend-plugin-api';
import type { JsonObject } from '@backstage/types';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import {
  FakeClock,
  ScriptedModel,
  SequentialIdGenerator,
  type ScriptedStep,
} from '@kwkevinchan/ai-chat-harness/testing';
import type {
  ContextBudget,
  Extensions,
  ItemLog,
  Limits,
  ModelClient,
} from '@kwkevinchan/ai-chat-harness';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { AsyncTaskToolGateway } from '../../adapters/asyncTasks/AsyncTaskToolGateway';
import type { TokenExchanger } from '../../adapters/tokenExchange/exchange';
import type { WorkflowSignaler } from '../../adapters/tokenExchange/signal';
import type { TokenExchangeConfig } from '../../config/tokenExchange';
import { MemoryAsyncTaskPollLimit } from '../../adapters/asyncTasks/MemoryAsyncTaskPollLimit';
import { asyncTaskContextProvider } from '../../adapters/asyncTasks/syncSessionTasks';
import { taskDispatchCheck } from '../../application/asyncTasks/taskDispatch';
import type { AsyncTaskSourceConfig } from '../../config/asyncTaskSource';
import { ActionsToolGateway } from '../../adapters/backstage/ActionsToolGateway';
import { ConfigAgentCatalog } from '../../adapters/backstage/ConfigAgentCatalog';
import { KnexAttachmentStore } from '../../adapters/persistence/KnexAttachmentStore';
import { KnexExpiredSessionRepository } from '../../adapters/persistence/KnexExpiredSessionRepository';
import { KnexAsyncTaskIndex } from '../../adapters/persistence/KnexAsyncTaskIndex';
import { KnexExternalThreadRepository } from '../../adapters/persistence/KnexExternalThreadRepository';
import { KnexItemLog } from '../../adapters/persistence/KnexItemLog';
import { KnexModelInputLog } from '../../adapters/persistence/KnexModelInputLog';
import { KnexQueuedMessageRepository } from '../../adapters/persistence/KnexQueuedMessageRepository';
import { KnexRunRepository } from '../../adapters/persistence/KnexRunRepository';
import { KnexSessionRepository } from '../../adapters/persistence/KnexSessionRepository';
import { KnexShareRepository } from '../../adapters/persistence/KnexShareRepository';
import { KnexWriteQuota } from '../../adapters/persistence/KnexWriteQuota';
import { PgRunCancelSignal } from '../../adapters/persistence/PgRunCancelSignal';
import { isPostgres } from '../../adapters/persistence/postgres';
import {
  CreateSession,
  TITLE_PROMPT_MARK,
  ToolsetScope,
  type HostEvent,
  type ImageSettings,
  type RunHandle,
} from '../../application';
import { OwnerOrShareAccessControl } from './OwnerOrShareAccessControl';
import { NoopRunCancelSignal } from '../../application/ports';
import type {
  AccessControl,
  AuditEvent,
  AuditLog,
  EntityReader,
  ExpiredRunNotifier,
  ExpiredSessionStore,
  MetricAttributes,
  MetricOptions,
  Metrics,
  Notifier,
  RunCancelSignal,
} from '../../application/ports';
import {
  DEFAULT_IMAGE_LIMITS,
  type EntityFacts,
  type LiveShareLimits,
  type Principal,
  type Run,
  type ToolOutputRule,
} from '../../domain';
import { createHost, type HostPorts } from '../../host';
import { createMigratedDb } from '../../__testUtils__';
import { shareRecipientsForTest } from '../../__testUtils__/shareCatalog';

// A host on a real database: sessions, runs and items in SQLite (PostgreSQL in
// CI), the real tool gateway on a fake actions registry, and a scripted model.
// `backend()` makes another backend on the same database.

function action(
  id: string,
  readOnly: boolean,
  output: unknown,
): ActionsServiceAction {
  return {
    id,
    pluginId: 'demo',
    name: id.split(':')[1],
    title: id,
    description: `The action ${id}`,
    schema: {
      input: {
        type: 'object',
        properties: { name: { type: 'string' } },
      } as any,
      output: { type: 'object' },
    },
    attributes: { readOnly, destructive: !readOnly, idempotent: readOnly },
    // The output the fake returns.
    ...({ output } as object),
  } as ActionsServiceAction;
}

export class FakeActions implements ActionsService {
  readonly invocations: {
    id: string;
    input: unknown;
    credentials: BackstageCredentials;
  }[] = [];
  readonly actions = [
    action('demo:read', true, { things: ['a'] }),
    action('demo:write', false, { changed: true }),
    action('demo:write2', false, { changed: 2 }),
  ];

  list = async (_options: { credentials: BackstageCredentials }) => ({
    actions: this.actions,
  });

  invoke = async (options: {
    id: string;
    input?: unknown;
    credentials: BackstageCredentials;
  }): Promise<{ output: any }> => {
    this.invocations.push({
      id: options.id,
      input: options.input,
      credentials: options.credentials,
    });
    return {
      output: (this.actions.find(a => a.id === options.id) as any).output,
    };
  };

  count(id: string): number {
    return this.invocations.filter(call => call.id === id).length;
  }
}

export class RecordingAuditLog implements AuditLog {
  readonly events: (AuditEvent & { outcome?: 'success' | 'fail' })[] = [];
  /** The reason of every failed event, in the order they ended. */
  readonly failures: string[] = [];

  async begin(event: AuditEvent) {
    const record: AuditEvent & { outcome?: 'success' | 'fail' } = {
      ...event,
    };
    this.events.push(record);
    return {
      success: async () => {
        record.outcome = 'success';
      },
      fail: async (reason: string) => {
        record.outcome = 'fail';
        this.failures.push(reason);
      },
    };
  }

  ids(): string[] {
    return this.events.map(e => e.eventId);
  }
}

/**
 * A catalog for the tests: the entities by their normalized ref, each one
 * readable by everyone or only by the users in `readers`. With `failing`,
 * every read throws, as a catalog that cannot be reached does.
 */
export class FakeEntityReader implements EntityReader {
  failing = false;
  /** Every read waits for ever, as a catalog that does not answer. */
  hanging = false;
  private started: () => void = () => undefined;
  /** Settles once a read began while `hanging`. */
  readonly hangingRead = new Promise<void>(resolve => {
    this.started = resolve;
  });
  readonly reads: { entityRef: string; principal: Principal }[] = [];

  constructor(
    private readonly entities: {
      ref: string;
      facts?: Partial<EntityFacts>;
      readers?: string[];
    }[] = [],
  ) {}

  async read(
    entityRef: string,
    principal: Principal,
  ): Promise<EntityFacts | undefined> {
    this.reads.push({ entityRef, principal });
    if (this.hanging) {
      this.started();
      return new Promise(() => undefined);
    }
    if (this.failing) {
      throw new Error('catalog at http://catalog.internal is down');
    }
    const found = this.entities.find(entity => entity.ref === entityRef);
    if (!found) return undefined;
    if (found.readers && !found.readers.includes(principal.userRef)) {
      return undefined;
    }
    const [kind, rest] = entityRef.split(':');
    const [namespace, name] = rest.split('/');
    return { kind, namespace, name, ...found.facts };
  }
}

export const jane: Principal = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
  credentials: mockCredentials.user('user:default/jane'),
};
/**
 * Jane with credentials that stay valid for a day after the start of the fake
 * clock: the queue starts the next run only for credentials that last (IN-16).
 */
export const janeFresh: Principal = {
  ...jane,
  credentialsExpireAt: '2026-01-02T00:00:00.000Z',
};
export const mallory: Principal = {
  userRef: 'user:default/mallory',
  ownershipRefs: ['user:default/mallory'],
  credentials: mockCredentials.user('user:default/mallory'),
};

/** The answer of `GET /input-config` for a router in a test. */
export const testInputConfig: ChatInputConfig = {
  images: {
    enabled: true,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
    maxPerMessage: 4,
    maxBytes: 5 * 1024 * 1024,
    maxBytesPerInput: 20 * 1024 * 1024,
    maxPendingPerSession: 12,
  },
  insertMaxPerRun: 5,
  queueMaxMessages: 5,
  references: { maxPerMessage: 5, maxTextLength: 4000 },
};

/**
 * Answers a title request without touching the scripted model, so a call that
 * names the session does not consume a step or show up in `inputs`.
 */
function withTitleAnswers(scripted: ScriptedModel): ModelClient {
  return {
    capabilities: scripted.capabilities,
    async *stream(input, opts) {
      if (input.system.startsWith(TITLE_PROMPT_MARK)) {
        yield { type: 'text', text: 'Generated title' };
        return;
      }
      yield* scripted.stream(input, opts);
    },
  };
}

export async function createWorld(
  options: {
    leaseSeconds?: number;
    limits?: Partial<Limits>;
    /** The limits on images, and whether the model reads them (it does by default). */
    images?: Partial<ImageSettings>;
    /** `aiChat.input.insert.maxPerRun`; 5 by default. */
    insertMaxPerRun?: number;
    /** `aiChat.input.references.maxPerMessage`; 5 by default. */
    maxReferences?: number;
    agents?: JsonObject;
    policy?: JsonObject;
    /** `aiChat.runsPerUser`; 3 by default. */
    runsPerUser?: number;
    /** `aiChat.approvalTimeoutSeconds`; 86400 by default. */
    approvalTimeoutSeconds?: number;
    /** The catalog the sessions are bound with; empty by default. */
    entities?: EntityReader;
    /** `aiChat.toolsets`; one `demo` toolset with every action by default. */
    toolsets?: JsonObject;
    /** Who may use which toolset; everyone may use every toolset by default. */
    access?: AccessControl;
    /** `aiChat.maxToolOutputChars`; 20000 by default. */
    maxToolOutputChars?: number;
    /** `aiChat.toolOutput`, as read from the configuration. */
    toolOutput?: ToolOutputRule[];
    /** The context budget of the runs; 100000 tokens and 6 steps by default. */
    budget?: ContextBudget;
    /** `aiChat.writesPerMinute`; no limit by default. */
    writesPerMinute?: number;
    /** `aiChat.sharing.live`; the defaults of the plugin when not given. */
    liveShares?: LiveShareLimits;
    /** `aiChat.sharing.signedInUsers`; on when not given. */
    signedInUsers?: { enabled: boolean };
    /** Where the retention keeps the expired sessions; nowhere by default. */
    expiredStore?: ExpiredSessionStore;
    /** External AgentRuntimes registered on the host; none by default. */
    agentRuntimes?: ReadonlyMap<string, AgentRuntime>;
  } = {},
) {
  const entities = options.entities ?? new FakeEntityReader();
  const knex = await createMigratedDb();
  const clock = new FakeClock();
  const ids = new SequentialIdGenerator('id');
  const images: ImageSettings = {
    ...DEFAULT_IMAGE_LIMITS,
    enabled: true,
    ...options.images,
  };
  // Filled by `backend`, which is where the sources are given.
  const dispatchSources: AsyncTaskSourceConfig[] = [];
  const isTaskDispatch = taskDispatchCheck({
    sources: dispatchSources,
    runtimes: options.agentRuntimes ?? new Map(),
  });
  const items = new KnexItemLog(knex, clock, {
    isTaskDispatch,
    maxInsertsPerRun: options.insertMaxPerRun,
    maxImageBytesPerInput: images.maxBytesPerInput,
  });
  const attachments = new KnexAttachmentStore(knex, clock, ids);
  const sessions = new KnexSessionRepository(
    knex,
    clock,
    ids,
    mockServices.logger.mock(),
  );
  const actions = new FakeActions();
  const audit = new RecordingAuditLog();
  const queue = new KnexQueuedMessageRepository(knex, clock, ids, {
    leaseSeconds: options.leaseSeconds,
    runsPerUser: options.runsPerUser,
  });
  const knownRuntimes = options.agentRuntimes
    ? new Set(options.agentRuntimes.keys())
    : undefined;
  const catalog = new ConfigAgentCatalog(
    mockServices.rootConfig({
      data: {
        aiChat: {
          toolsets: options.toolsets ?? {
            demo: { actions: ['demo:*'], default: true },
          },
          ...(options.agents && { agents: options.agents }),
          ...(options.policy && { policy: options.policy }),
        },
      },
    }),
    mockServices.logger.mock(),
    undefined,
    undefined,
    undefined,
    knownRuntimes,
  );
  const access = options.access ?? new OwnerOrShareAccessControl();
  const toolsetScope = new ToolsetScope({ sessions, agents: catalog, access });
  const cancelSignals: PgRunCancelSignal[] = [];
  const limits: Limits = {
    maxSteps: 10,
    maxToolCallsPerRun: 30,
    runTimeoutSeconds: 300,
    maxToolCallsPerStep: 8,
    readConcurrency: 4,
    toolTimeoutSeconds: 60,
    ...options.limits,
  };

  /** Another backend process on the same database. */
  function backend(
    script: ScriptedStep[],
    extra: {
      items?: (inner: ItemLog) => ItemLog;
      model?: ModelClient;
      /** The clients of the models besides `default`. */
      models?: ReadonlyMap<string, ModelClient>;
      rateLimits?: HostPorts['rateLimits'];
      /** Retries by model id. An id that is missing is not retried. */
      maxRetries?: HostPorts['maxRetries'];
      notifier?: Notifier;
      expiredRunNotifier?: ExpiredRunNotifier;
      notificationLinkPath?: string;
      extensions?: Extensions;
      /** Where the measurements go; nowhere by default. */
      metrics?: Metrics;
      heartbeatMs?: number;
      /** `aiChat.concurrentRunsLimit`; no limit by default. */
      concurrentRunsLimit?: number;
      /**
       * Replaces the cancel signal. A no-op keeps the heartbeat as the only
       * way another backend hears a cancel.
       */
      cancelSignal?: RunCancelSignal;
      /**
       * Opens a dedicated PostgreSQL `LISTEN` connection when running on
       * PostgreSQL. Off by default so unrelated integration suites do not hold
       * extra raw connections in parallel.
       */
      listenForCancel?: boolean;
      /**
       * Runs around every `transition` of this backend: `call()` makes the
       * change. For tests that need something to happen just before or after.
       */
      aroundTransition?: (
        info: { runId: string; to: string },
        call: () => Promise<Run>,
      ) => Promise<Run>;
      /** Wraps dispatch actions and syncs their status before each model call. */
      asyncTasks?: {
        sources: readonly AsyncTaskSourceConfig[];
        tokenExchange?: TokenExchangeConfig;
        exchange?: TokenExchanger;
        signaler?: WorkflowSignaler;
      };
      modelMetadata?: HostPorts['modelMetadata'];
      prompts?: HostPorts['prompts'];
      toolLoading?: HostPorts['settings']['toolLoading'];
      maxToolOutputChars?: number;
      tools?: HostPorts['tools'];
      pageSnapshot?: HostPorts['pageSnapshot'];
      crossSession?: HostPorts['crossSession'];
      pageContext?: HostPorts['pageContext'];
    } = {},
  ) {
    const model = new ScriptedModel(script, { images: images.enabled });
    // A title call is not a step of the script: the tests keep counting the
    // calls of the conversation, and a session that ends normally is named.
    const modelForHost = withTitleAnswers(model);
    const runs = new KnexRunRepository(knex, clock, ids, {
      leaseSeconds: options.leaseSeconds,
      runsPerUser: options.runsPerUser,
      approvalTimeoutSeconds: options.approvalTimeoutSeconds,
    });
    const logger = mockServices.logger.mock();
    let cancelSignal = extra.cancelSignal;
    if (!cancelSignal) {
      if (extra.listenForCancel && isPostgres(knex)) {
        const signal = new PgRunCancelSignal(knex, logger);
        cancelSignals.push(signal);
        cancelSignal = signal;
      } else {
        cancelSignal = new NoopRunCancelSignal();
      }
    }
    const hooked = extra.aroundTransition
      ? (new Proxy(runs, {
          get(target, prop) {
            const value = Reflect.get(target, prop);
            if (prop === 'transition') {
              return (runId: string, to: string, opts: unknown) =>
                extra.aroundTransition!({ runId, to }, () =>
                  (target.transition as any)(runId, to, opts),
                );
            }
            return typeof value === 'function' ? value.bind(target) : value;
          },
        }) as KnexRunRepository)
      : runs;
    const actionsGateway = new ActionsToolGateway({
      actions,
      catalog,
      logger,
      enabledToolsets: ctx =>
        toolsetScope.offered({
          sessionId: ctx.sessionId,
          principal: ctx.principal as Principal,
        }),
      maxOutputChars: options.maxToolOutputChars ?? 20000,
      ...(options.toolOutput && { toolOutput: options.toolOutput }),
      ...(options.writesPerMinute !== undefined && {
        writeQuota: {
          quota: new KnexWriteQuota(knex),
          perMinute: options.writesPerMinute,
          clock,
        },
      }),
    });
    const asyncSources = extra.asyncTasks?.sources ?? [];
    dispatchSources.push(...asyncSources);
    const asyncTools =
      asyncSources.length > 0
        ? new AsyncTaskToolGateway({
            inner: actionsGateway,
            sources: asyncSources,
            items,
            audit,
            clock,
            logger,
            policy: () => catalog.policy(),
            tokenExchange: extra.asyncTasks?.tokenExchange,
            exchange: extra.asyncTasks?.exchange,
          })
        : undefined;
    const asyncProvider = asyncTools
      ? asyncTaskContextProvider({
          gateway: asyncTools,
          items,
          runs: hooked,
          sources: asyncSources,
          logger,
          now: () => clock.now(),
        })
      : undefined;
    const extensions =
      extra.extensions || asyncProvider
        ? {
            ...extra.extensions,
            contextProviders: [
              ...(extra.extensions?.contextProviders ?? []),
              ...(asyncProvider ? [asyncProvider] : []),
            ],
          }
        : undefined;
    const host = createHost({
      items: extra.items
        ? Object.assign(extra.items(items), {
            firstUserMessageTexts: (sessionIds: readonly string[]) =>
              items.firstUserMessageTexts(sessionIds),
            latestUserMessage: (sessionId: string) =>
              items.latestUserMessage(sessionId),
          })
        : items,
      sessions,
      runs: hooked,
      queue,
      attachments,
      shares: new KnexShareRepository(knex, clock, ids),
      modelInputs: new KnexModelInputLog(knex, clock),
      asyncTaskIndex: new KnexAsyncTaskIndex(knex, clock),
      isTaskDispatch,
      access,
      entities,
      images,
      insertMaxPerRun: options.insertMaxPerRun,
      ...(options.maxReferences !== undefined && {
        references: { maxPerMessage: options.maxReferences },
      }),
      ...(extra.pageSnapshot && { pageSnapshot: extra.pageSnapshot }),
      ...(extra.pageContext && { pageContext: extra.pageContext }),
      ...(extra.crossSession && { crossSession: extra.crossSession }),
      agents: catalog,
      tools: extra.tools ?? asyncTools ?? actionsGateway,
      model: extra.model ?? modelForHost,
      ...(extra.models && { models: extra.models }),
      ...(extra.modelMetadata && { modelMetadata: extra.modelMetadata }),
      ...(extra.rateLimits && { rateLimits: extra.rateLimits }),
      ...(extra.maxRetries && { maxRetries: extra.maxRetries }),
      audit,
      clock,
      ids,
      logger,
      ...(extra.notifier && { notifier: extra.notifier }),
      ...(extra.expiredRunNotifier && {
        expiredRunNotifier: extra.expiredRunNotifier,
      }),
      ...(extra.notificationLinkPath && {
        notificationLinkPath: extra.notificationLinkPath,
      }),
      ...(extensions && { extensions }),
      ...(extra.prompts && { prompts: extra.prompts }),
      ...(asyncTools && {
        asyncTasks: {
          refresher: {
            refresh: args =>
              asyncTools.refresh({
                snapshot: args.snapshot,
                signal: args.signal,
                ctx: {
                  sessionId: args.sessionId,
                  runId: 'async-task-poll',
                  principal: args.principal,
                },
              }),
          },
          limiter: new MemoryAsyncTaskPollLimit(
            new Map(
              asyncSources.map(source => [
                source.id,
                source.polling.maxPerMinute,
              ]),
            ),
            () => clock.now().getTime(),
          ),
          refreshTimeoutMs: (() => {
            const bySource = new Map(
              asyncSources.map(source => [source.id, source.refresh.timeoutMs]),
            );
            return (sourceId: string) => bySource.get(sourceId);
          })(),
        },
      }),
      ...(extra.metrics && { metrics: extra.metrics }),
      settings: {
        limits,
        budget: options.budget ?? { tokenBudget: 100000, keepRecentSteps: 6 },
        ...(extra.toolLoading && { toolLoading: extra.toolLoading }),
        ...(extra.maxToolOutputChars !== undefined && {
          maxToolOutputChars: extra.maxToolOutputChars,
        }),
      },
      ...(extra.asyncTasks && {
        dispatch: {
          sources: asyncSources,
          tokenExchange: extra.asyncTasks.tokenExchange,
          exchange: extra.asyncTasks.exchange,
          signaler: extra.asyncTasks.signaler,
        },
      }),
      heartbeatMs: extra.heartbeatMs ?? 60_000,
      concurrentRunsLimit: extra.concurrentRunsLimit,
      cancelSignal,
      ...(options.liveShares && { liveShares: options.liveShares }),
      ...(options.signedInUsers && { signedInUsers: options.signedInUsers }),
      recipients: shareRecipientsForTest(),
      ...(options.expiredStore && {
        expiredSessions: {
          sessions: new KnexExpiredSessionRepository(knex),
          store: options.expiredStore,
        },
      }),
      ...(options.agentRuntimes && {
        agentRuntimes: options.agentRuntimes,
        externalThreads: new KnexExternalThreadRepository(knex),
      }),
    });
    return { ...host, model, runs, logger, cancelSignal };
  }

  return {
    knex,
    clock,
    items,
    queue,
    attachments,
    sessions,
    actions,
    audit,
    backend,
    async newSession(principal: Principal = jane, agentId?: string) {
      return new CreateSession({
        sessions,
        agents: catalog,
        entities,
        access,
      }).execute({
        principal,
        ...(agentId !== undefined && { agentId }),
      });
    },
    async runRow(runId: string) {
      return knex('runs').where({ id: runId }).first();
    },
    /** PostgreSQL gives a count as text, SQLite as a number. */
    async runCount() {
      const [row] = await knex('runs').count({ n: '*' });
      return Number(row.n);
    },
    async runningRows() {
      return knex('runs').whereIn('status', ['running']).select('id');
    },
    cleanup: async () => {
      await Promise.all(cancelSignals.map(signal => signal.close()));
      await knex.destroy();
    },
  };
}

/** Reads the events to the end and waits for the run to be up to date. */
export async function drain(handle: RunHandle): Promise<HostEvent[]> {
  const events: HostEvent[] = [];
  for await (const event of handle.events) events.push(event);
  await handle.done;
  return events;
}

/** Waits until `condition` holds, or fails after five seconds. */
export async function until(condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

/** Metrics that keep every instrument and every measurement. */
export class RecordingMetrics implements Metrics {
  readonly instruments: {
    kind: 'counter' | 'upDownCounter' | 'histogram';
    name: string;
    options: MetricOptions;
  }[] = [];
  readonly measurements: {
    name: string;
    value: number;
    attributes: MetricAttributes;
  }[] = [];

  counter(name: string, options: MetricOptions) {
    this.instruments.push({ kind: 'counter', name, options });
    return {
      add: (value: number, attributes: MetricAttributes) => {
        this.measurements.push({ name, value, attributes: { ...attributes } });
      },
    };
  }

  upDownCounter(name: string, options: MetricOptions) {
    this.instruments.push({ kind: 'upDownCounter', name, options });
    return {
      add: (value: number, attributes: MetricAttributes) => {
        this.measurements.push({ name, value, attributes: { ...attributes } });
      },
    };
  }

  histogram(name: string, options: MetricOptions) {
    this.instruments.push({ kind: 'histogram', name, options });
    return {
      record: (value: number, attributes: MetricAttributes) => {
        this.measurements.push({ name, value, attributes: { ...attributes } });
      },
    };
  }

  of(name: string) {
    return this.measurements.filter(m => m.name === name);
  }
}
