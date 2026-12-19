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
  coreServices,
  createBackendPlugin,
  resolvePackagePath,
} from '@backstage/backend-plugin-api';
import {
  actionsRegistryServiceRef,
  actionsServiceRef,
  metricsServiceRef,
} from '@backstage/backend-plugin-api/alpha';
import { InputError } from '@backstage/errors';
import type { LanguageModel } from 'ai';
import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { planContextProvider } from '@kwkevinchan/ai-chat-harness';
import {
  aiChatDelegationAutoApprovePermission,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatHarnessExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
  createOAuth2ClientCredentialsFetch,
  type AiChatEmbeddingClient,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createToolGateway } from './createToolGateway';
import { AsyncTaskToolGateway } from './adapters/asyncTasks/AsyncTaskToolGateway';
import { statusInputOf } from './adapters/asyncTasks/mapTask';
import { KeycloakTokenExchange } from './adapters/tokenExchange/exchange';
import { TemporalWorkflowSignaler } from './adapters/tokenExchange/signal';
import { MemoryAsyncTaskPollLimit } from './adapters/asyncTasks/MemoryAsyncTaskPollLimit';
import { asyncTaskContextProvider } from './adapters/asyncTasks/syncSessionTasks';
import {
  createServiceActionsListCache,
  createWatchdogStatusChecker,
} from './adapters/asyncTasks/watchdogStatusChecker';
import { AiChatHarnessRegistry } from './adapters/backstage/AiChatHarnessRegistry';
import { AuditorAuditLog } from './adapters/backstage/AuditorAuditLog';
import { BackstageMetrics } from './adapters/backstage/BackstageMetrics';
import { CatalogEntityReader } from './adapters/backstage/CatalogEntityReader';
import { ConfigAgentCatalog } from './adapters/backstage/ConfigAgentCatalog';
import { registerExcalidrawAction } from './adapters/backstage/excalidrawAction';
import { PermissionAccessControl } from './adapters/backstage/PermissionAccessControl';
import { principalFromRequest } from './adapters/backstage/principalFromRequest';
import { registerSessionAccess } from './adapters/backstage/sessionAccess';
import { registerToolsetAccess } from './adapters/backstage/toolsetAccess';
import { createRouter } from './adapters/http';
import { inputConfigOf } from './adapters/http/controllers/attachments';
import { wrapEmbeddingProviderResult } from './adapters/model/AiSdkEmbeddingClient';
import { AiSdkModelClient } from './adapters/model/AiSdkModelClient';
import { builtInEmbeddingProviders } from './adapters/model/builtInEmbeddingProviders';
import { builtInModelProviders } from './adapters/model/builtInProviders';
import {
  DeferredModelsHandle,
  createManagedModelsHandle,
} from './adapters/model/DeferredModelsHandle';
import {
  S3AttachmentObjects,
  S3ExpiredSessionStore,
} from './adapters/objectStorage';
import { createCatalogSkillProvider } from './adapters/skills/catalogSkillProvider';
import { limitSkillContent } from './adapters/skills/limitSkillContent';
import {
  loadSkillsFromDirectories,
  mergeSkills,
} from './adapters/skills/loadSkillDirectories';
import {
  DelegationJweCrypto,
  KeycloakBearerBackstageClient,
  KeycloakDelegationTokenClient,
} from './adapters/delegation';
import {
  assertSingleSqliteConnection,
  KnexAsyncTaskWatchRepository,
  KnexAttachmentStore,
  KnexDelegationRepository,
  KnexExpiredSessionRepository,
  KnexItemLog,
  KnexModelCallLimiter,
  KnexModelInputLog,
  KnexQueuedMessageRepository,
  KnexRunRepository,
  KnexSessionRepository,
  KnexShareRepository,
  KnexWriteQuota,
  PgRunCancelSignal,
  KnexExternalThreadRepository,
  isPostgres,
  DeferredRunItemsReader,
  KnexRunItemsReader,
} from './adapters/persistence';
import { SystemClock, UuidGenerator } from './adapters/system';
import {
  readAiChatConfig,
  type EmbeddingSettings,
  type ModelSettings,
} from './config';
import { readMcpConfig } from './mcpConfig';
import {
  DEFAULT_MODEL_ID,
  RunTelemetry,
  ToolsetScope,
  entityContextProvider,
  userContextProvider,
} from './application';
import type { Principal } from './domain';
import {
  DelegatingAsyncTaskNotifier,
  DelegatingDelegationNotifier,
  DelegatingExpiredRunNotifier,
  DelegatingNotifier,
  NoopRunCancelSignal,
} from './application/ports';
import { createHost } from './host';
import { aiChatNotificationsExtensionPoint } from './notifications';
import { urlForLog } from './safeUrl';
import { aiChatSignalsExtensionPoint } from './signalsExtensionPoint';

/** How often the runs whose lease expired are marked `expired`. */
const EXPIRE_STALE_RUNS_EVERY = { seconds: 30 };

/** How often the images that no message uses are deleted (IN-04). */
const PURGE_ATTACHMENTS_EVERY = { hours: 1 };

/**
 * How often sessions past `aiChat.retention.days` are deleted (SE-05), and
 * kept in `aiChat.retention.expired` first when it is set (SE-07).
 * The same hour as the unused images: a day is the unit of the retention.
 */
const PURGE_EXPIRED_SESSIONS_EVERY = { hours: 1 };

/**
 * Backend plugin of the AI chat. Serves the routes under `/api/ai-chat`: the
 * conversations of the signed-in user and the response streams. The model
 * calls the actions of the actions registry as that user; an action that is
 * not read-only runs only after the user allowed it in the chat. The
 * decisions and the invocations of such actions are recorded with the
 * auditor.
 *
 * @public
 */
export const aiChatPlugin = createBackendPlugin({
  pluginId: 'ai-chat',
  register(env) {
    const notifier = new DelegatingNotifier();
    env.registerExtensionPoint(aiChatSignalsExtensionPoint, {
      setNotifier(next) {
        notifier.use(next);
      },
    });
    const expiredRunNotifier = new DelegatingExpiredRunNotifier();
    const asyncTaskNotifier = new DelegatingAsyncTaskNotifier();
    const delegationNotifier = new DelegatingDelegationNotifier();
    env.registerExtensionPoint(aiChatNotificationsExtensionPoint, {
      setExpiredRunNotifier(next) {
        expiredRunNotifier.use(next);
      },
      setAsyncTaskNotifier(next) {
        asyncTaskNotifier.use(next);
      },
      setDelegationNotifier(next) {
        delegationNotifier.use(next);
      },
    });
    // Modules of this plugin run their init before this one, and they add to
    // the registry through the extension point. It has to exist before that.
    const harnessExtensions = new AiChatHarnessRegistry();
    env.registerExtensionPoint(aiChatHarnessExtensionPoint, harnessExtensions);
    // Modules read the items of a run through this. The reader waits until
    // the database is open, below.
    const runItems = new DeferredRunItemsReader();
    env.registerExtensionPoint(aiChatRunItemsExtensionPoint, {
      getRunItemsReader: () => runItems,
    });
    // Modules access managed LLM and embedding clients through this lazy
    // handle, connected once providers are initialized below.
    const modelsHandle = new DeferredModelsHandle();
    env.registerExtensionPoint(aiChatModelsExtensionPoint, {
      getModelsHandle: () => modelsHandle,
    });
    env.registerInit({
      deps: {
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        auditor: coreServices.auditor,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        auth: coreServices.auth,
        discovery: coreServices.discovery,
        httpRouter: coreServices.httpRouter,
        database: coreServices.database,
        rootLifecycle: coreServices.rootLifecycle,
        scheduler: coreServices.scheduler,
        actions: actionsServiceRef,
        actionsRegistry: actionsRegistryServiceRef,
        metrics: metricsServiceRef,
        catalogService: catalogServiceRef,
        urlReader: coreServices.urlReader,
        permissions: coreServices.permissions,
        permissionsRegistry: coreServices.permissionsRegistry,
      },
      async init({
        logger,
        config,
        auditor,
        httpAuth,
        userInfo,
        auth,
        discovery,
        httpRouter,
        database,
        rootLifecycle,
        scheduler,
        actions,
        actionsRegistry,
        metrics,
        catalogService,
        urlReader,
        permissions,
        permissionsRegistry,
      }) {
        registerExcalidrawAction(actionsRegistry);
        const aiChat = readAiChatConfig(config);
        const mcp = readMcpConfig(config);
        const directorySkills = await loadSkillsFromDirectories(
          aiChat.skills.directories,
          logger,
        );
        const skills = mergeSkills(
          directorySkills,
          harnessExtensions.skills(),
        ).map(skill => limitSkillContent(skill, aiChat.maxToolOutputChars));
        const staticSkillIds = new Set(skills.map(skill => skill.id));
        const builtInSkillProviders = aiChat.skills.catalog.enabled
          ? [
              createCatalogSkillProvider({
                catalog: catalogService,
                urlReader,
                logger,
                agents: aiChat.skills.catalog.agents,
                lifecycle: aiChat.skills.catalog.lifecycle,
                cacheTtlSeconds: aiChat.skills.catalog.cacheTtlSeconds,
              }),
            ]
          : [];
        const hasDynamicSkillProviders =
          builtInSkillProviders.length > 0 ||
          harnessExtensions.skillProviderCount() > 0;
        const knownSkills = hasDynamicSkillProviders
          ? undefined
          : staticSkillIds;
        const configuredModels = new Map<string, ModelSettings>([
          [DEFAULT_MODEL_ID, aiChat.llm],
          ...aiChat.models,
        ]);
        const moduleModels = harnessExtensions.modelClients();
        for (const id of moduleModels.keys()) {
          // A module adds models; it never replaces one of the configuration.
          if (configuredModels.has(id)) {
            throw new InputError(
              `model client ${id} is already defined in the configuration`,
            );
          }
        }
        const knownModels = new Set([
          ...configuredModels.keys(),
          ...moduleModels.keys(),
        ]);
        const agentRuntimes = harnessExtensions.agentRuntimes();
        const knownRuntimes = new Set(agentRuntimes.keys());
        // Reads and checks the toolsets, the policy and the agents, and warns
        // about the deprecated include and exclude lists.
        const catalog = new ConfigAgentCatalog(
          config,
          logger,
          harnessExtensions.agents(),
          knownSkills,
          knownModels,
          knownRuntimes,
        );
        logger.info(
          `AI chat extensions: ${harnessExtensions.agents().length} agent(s), ${
            agentRuntimes.size
          } runtime(s), ${harnessExtensions.hookCount()} hook(s), ${
            skills.length
          } skill(s), ${
            harnessExtensions.skillProviderCount() +
            builtInSkillProviders.length
          } skill provider(s), ${
            moduleModels.size
          } model client(s), ${harnessExtensions.contextProviderCount()} context provider(s)`,
        );
        const toolsets = await catalog.toolsets();
        logger.info(
          `AI chat toolsets: ${toolsets.map(t => t.id).join(', ') || 'none'}`,
        );
        const db = await database.getClient();
        // SQLite has no row locks. More than one connection can fail a
        // transaction with SQLITE_BUSY instead of waiting in lock order.
        assertSingleSqliteConnection(db);
        if (!database.migrations?.skip) {
          await db.migrate.latest({
            directory: resolvePackagePath(
              '@kwkevinchan/backstage-plugin-ai-chat-backend',
              'migrations',
            ),
          });
        }
        runItems.connect(new KnexRunItemsReader(db));

        const clock = new SystemClock();
        const ids = new UuidGenerator();
        const telemetry = new RunTelemetry(
          new BackstageMetrics(metrics),
          logger,
        );
        const recordS3 = (
          op: 'put' | 'get' | 'delete' | 'copy',
          result: 'ok' | 'failed',
        ) => telemetry.storageOperation('s3', op, result);
        const items = new KnexItemLog(db, clock, {
          maxInsertsPerRun: aiChat.input.insertMaxPerRun,
          maxImageBytesPerInput: aiChat.input.images.maxBytesPerInput,
        });
        const attachments = new KnexAttachmentStore(
          db,
          clock,
          ids,
          aiChat.attachments.store === 's3'
            ? {
                objects: S3AttachmentObjects.create(
                  aiChat.attachments.s3,
                  recordS3,
                ),
                logger,
              }
            : undefined,
        );
        const entities = new CatalogEntityReader(catalogService);
        const sessions = new KnexSessionRepository(
          db,
          clock,
          ids,
          logger,
          attachments,
        );
        const shares = new KnexShareRepository(db, clock, ids);
        const modelInputs = new KnexModelInputLog(db, clock);
        if (aiChat.delegation.enabled) {
          permissionsRegistry.addPermissions([
            aiChatDelegationAutoApprovePermission,
          ]);
        }
        const authorizer = registerSessionAccess(permissionsRegistry, {
          sessions,
          shares,
        });
        const access = new PermissionAccessControl({
          permissions,
          authorizer,
          toolsetAuthorizer: registerToolsetAccess(permissionsRegistry, {
            agents: catalog,
          }),
          permissionsEnabled:
            config.getOptionalBoolean('permission.enabled') ?? false,
        });
        const toolsetScope = new ToolsetScope({
          sessions,
          agents: catalog,
          access,
        });
        const baseFetch = harnessExtensions.modelFetch();
        const resolveFetch = (
          providerAuth?: ProviderAuthConfig,
        ): typeof fetch | undefined => {
          if (providerAuth) {
            return createOAuth2ClientCredentialsFetch(
              providerAuth,
              baseFetch ? { fetchImpl: baseFetch } : {},
            );
          }
          return baseFetch;
        };
        const factories = builtInModelProviders();
        for (const [name, factory] of harnessExtensions.modelProviders()) {
          if (factories.has(name)) {
            throw new InputError(
              `model provider ${name} is already registered`,
            );
          }
          factories.set(name, factory);
        }
        for (const [id, settings] of configuredModels) {
          if (!factories.has(settings.provider)) {
            throw new InputError(
              `model ${id}: unknown provider ${settings.provider}`,
            );
          }
        }
        const clientOf = (settings: ModelSettings): ModelClient => {
          const factory = factories.get(settings.provider);
          if (!factory) {
            throw new InputError(
              `model provider ${settings.provider} is not registered`,
            );
          }
          const fetchImpl = resolveFetch(settings.auth);
          return new AiSdkModelClient(
            asLanguageModel(
              factory({
                ...settings,
                ...(fetchImpl !== undefined && { fetch: fetchImpl }),
              }),
              settings.provider,
            ),
            {
              provider: settings.provider,
              images: settings.images,
              reasoning: settings.reasoning,
              parallelToolCalls: settings.parallelToolCalls,
              timeoutMs: settings.timeoutMs,
              reportUsage: settings.reportUsage,
            },
          );
        };
        const defaultModelClient = clientOf(aiChat.llm);
        const extraModelClients = new Map<string, ModelClient>([
          ...[...aiChat.models].map(
            ([id, settings]) => [id, clientOf(settings)] as const,
          ),
          ...moduleModels,
        ]);
        const allModelClients = new Map<string, ModelClient>([
          [DEFAULT_MODEL_ID, defaultModelClient],
          ...extraModelClients,
        ]);

        const embeddingFactories = builtInEmbeddingProviders();
        for (const [name, factory] of harnessExtensions.embeddingProviders()) {
          if (embeddingFactories.has(name)) {
            throw new InputError(
              `embedding provider ${name} is already registered`,
            );
          }
          embeddingFactories.set(name, factory);
        }
        const configuredEmbeddings = new Map<string, EmbeddingSettings>([
          ...(aiChat.embedding
            ? ([[DEFAULT_MODEL_ID, aiChat.embedding]] as const)
            : []),
          ...aiChat.embeddings,
        ]);
        for (const [id, settings] of configuredEmbeddings) {
          if (!embeddingFactories.has(settings.provider)) {
            throw new InputError(
              `embedding ${id}: unknown provider ${settings.provider}`,
            );
          }
        }
        const resolvedEmbeddings = new Map<string, AiChatEmbeddingClient>();
        for (const [id, settings] of configuredEmbeddings) {
          const factory = embeddingFactories.get(settings.provider)!;
          const fetchImpl = resolveFetch(settings.auth);
          const providerSettings = {
            model: settings.model,
            dimensions: settings.dimensions,
            sendDimensions: settings.sendDimensions,
            ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
            ...(settings.baseUrl !== undefined && {
              baseUrl: settings.baseUrl,
            }),
            timeoutMs: settings.timeoutMs,
            ...(settings.auth !== undefined && { auth: settings.auth }),
            ...(fetchImpl !== undefined && { fetch: fetchImpl }),
          };
          resolvedEmbeddings.set(
            id,
            wrapEmbeddingProviderResult(
              factory(providerSettings),
              { ...providerSettings, batchSize: settings.batchSize },
              settings.provider,
            ),
          );
        }
        modelsHandle.connect(
          createManagedModelsHandle({
            models: allModelClients,
            embeddings: resolvedEmbeddings,
          }),
        );
        const modelMetadata = new Map(
          [...configuredModels].map(([id, settings]) => [
            id,
            {
              id,
              ...(settings.title !== undefined && { title: settings.title }),
              images: settings.images,
              reasoning: settings.reasoning,
              ...(settings.contextWindow !== undefined && {
                contextWindow: settings.contextWindow,
              }),
            },
          ]),
        );
        const requestsPerMinute = new Map<string, number>();
        for (const [id, settings] of configuredModels) {
          if (settings.requestsPerMinute !== undefined) {
            requestsPerMinute.set(id, settings.requestsPerMinute);
          }
        }
        const audit = new AuditorAuditLog(auditor);
        const watchdogActionsListCache = aiChat.asyncTaskWatchdog.enabled
          ? createServiceActionsListCache(actions)
          : undefined;
        const writeQuota =
          aiChat.writesPerMinute !== undefined
            ? {
                quota: new KnexWriteQuota(db),
                perMinute: aiChat.writesPerMinute,
              }
            : undefined;
        const toolGateway = createToolGateway({
          actions: watchdogActionsListCache?.actions ?? actions,
          catalog,
          logger,
          enabledToolsets: ctx =>
            toolsetScope.offered({
              sessionId: ctx.sessionId,
              principal: ctx.principal as Principal,
            }),
          maxOutputChars: aiChat.maxToolOutputChars,
          toolOutput: aiChat.toolOutput,
          ...(writeQuota && {
            writeQuota: {
              ...writeQuota,
              clock,
            },
          }),
          mcp,
          audit,
        });
        const runs = new KnexRunRepository(db, clock, ids, {
          runsPerUser: aiChat.runsPerUser,
          approvalTimeoutSeconds: aiChat.approvalTimeoutSeconds,
        });
        const asyncSources = aiChat.asyncTasks.sources;
        const tokenExchange = aiChat.tokenExchange;
        const exchanger =
          tokenExchange.enabled &&
          tokenExchange.tokenUrl &&
          tokenExchange.clientId &&
          tokenExchange.clientSecret &&
          tokenExchange.audience &&
          tokenExchange.encryptionKey
            ? new KeycloakTokenExchange({
                tokenUrl: tokenExchange.tokenUrl,
                clientId: tokenExchange.clientId,
                clientSecret: tokenExchange.clientSecret,
                audience: tokenExchange.audience,
                timeoutMs: tokenExchange.timeoutMs,
              })
            : undefined;
        const signaler = new TemporalWorkflowSignaler({
          discovery,
          auth,
          pluginId: tokenExchange.temporalPluginId,
          signalName: tokenExchange.reauthSignal,
          logger,
        });
        if (!aiChat.asyncTaskWatchdog.enabled) {
          try {
            const removed = await new KnexAsyncTaskWatchRepository(
              db,
            ).deleteAll();
            if (removed > 0) {
              logger.info(
                `Cleared ${removed} stale async task watch row(s) because aiChat.asyncTaskWatchdog.enabled is false`,
              );
            }
          } catch (error) {
            logger.warn('Could not clear stale async task watches on startup', {
              reason: error instanceof Error ? error.name : 'failed',
            });
          }
        }
        const asyncTaskWatches =
          asyncSources.length > 0 && aiChat.asyncTaskWatchdog.enabled
            ? new KnexAsyncTaskWatchRepository(db)
            : undefined;
        const hostRef: { current?: ReturnType<typeof createHost> } = {};
        const asyncTools =
          asyncSources.length > 0
            ? new AsyncTaskToolGateway({
                inner: toolGateway.gateway,
                sources: asyncSources,
                items,
                audit,
                clock,
                logger,
                policy: () => catalog.policy(),
                tokenExchange,
                exchange: exchanger,
                watches: asyncTaskWatches,
                ...(aiChat.delegation.active &&
                  aiChat.delegation.proactiveReport.enabled &&
                  asyncTaskWatches && {
                    proactiveReport: input =>
                      hostRef.current?.delegation?.proactive?.issue({
                        ...input,
                      }) ?? Promise.resolve(false),
                  }),
              })
            : undefined;
        // A connection of its own, outside the pool. SQLite has no
        // LISTEN / NOTIFY; the heartbeat is the only signal there.
        const cancelSignal = isPostgres(db)
          ? new PgRunCancelSignal(db, logger)
          : new NoopRunCancelSignal();
        const host = createHost({
          items,
          sessions,
          runs,
          queue: new KnexQueuedMessageRepository(db, clock, ids, {
            runsPerUser: aiChat.runsPerUser,
          }),
          shares,
          modelInputs,
          externalThreads: new KnexExternalThreadRepository(db),
          agentRuntimes,
          toolOutput: {
            rules: aiChat.toolOutput,
            maxChars: aiChat.maxToolOutputChars,
          },
          access,
          attachments,
          entities,
          agents: catalog,
          tools: asyncTools ?? toolGateway.gateway,
          model: defaultModelClient,
          models: extraModelClients,
          modelMetadata,
          rateLimits: {
            limiter: new KnexModelCallLimiter(db),
            requestsPerMinute,
          },
          audit,
          clock,
          ids,
          logger,
          telemetry,
          concurrentRunsLimit: aiChat.concurrentRunsLimit,
          queueMaxMessages: aiChat.input.queueMaxMessages,
          insertMaxPerRun: aiChat.input.insertMaxPerRun,
          images: { ...aiChat.input.images, enabled: aiChat.llm.images },
          references: aiChat.input.references,
          pageSnapshot: aiChat.input.pageSnapshot,
          dispatch: {
            sources: asyncSources,
            tokenExchange,
            exchange: exchanger,
            signaler,
          },
          settings: {
            limits: {
              maxSteps: aiChat.maxSteps,
              maxToolCallsPerRun: aiChat.maxToolCallsPerRun,
              runTimeoutSeconds: aiChat.runTimeoutSeconds,
              maxToolCallsPerStep: aiChat.maxToolCallsPerStep,
              readConcurrency: aiChat.readConcurrency,
              toolTimeoutSeconds: aiChat.toolTimeoutSeconds,
            },
            budget: {
              ...aiChat.context,
              tokensPerImage: aiChat.input.images.tokensPerImage,
              maxImageBytesPerInput: aiChat.input.images.maxBytesPerInput,
            },
          },
          ...(aiChat.prompts !== undefined && { prompts: aiChat.prompts }),
          retentionDays: aiChat.retentionDays,
          ...(aiChat.expiredSessions.store === 's3' && {
            expiredSessions: {
              sessions: new KnexExpiredSessionRepository(db),
              store: S3ExpiredSessionStore.create(
                aiChat.expiredSessions.s3,
                recordS3,
              ),
            },
          }),
          liveShares: aiChat.sharing.live,
          extensions: {
            ...harnessExtensions.extensions({
              logger,
              maxToolOutputChars: aiChat.maxToolOutputChars,
              builtInContextProviders: [
                userContextProvider(),
                entityContextProvider(entities),
                planContextProvider(items),
                ...(asyncTools
                  ? [
                      asyncTaskContextProvider({
                        gateway: asyncTools,
                        items,
                        runs,
                        sources: asyncSources,
                        logger,
                        now: () => clock.now(),
                      }),
                    ]
                  : []),
              ],
              builtInSkillProviders,
              staticSkillIds,
              toolOutput: aiChat.toolOutput,
            }),
            skills,
          },
          notifier,
          expiredRunNotifier,
          asyncTaskNotifier,
          delegationNotifier,
          notificationLinkPath: aiChat.notifications.linkPath,
          cancelSignal,
          ...(aiChat.delegation.active &&
            aiChat.delegation.tokenExchange && {
              delegation: {
                repository: new KnexDelegationRepository(db),
                crypto: new DelegationJweCrypto(
                  aiChat.delegation.tokenExchange.encryptionKey,
                ),
                tokenClient: new KeycloakDelegationTokenClient({
                  tokenUrl: aiChat.delegation.tokenExchange.tokenUrl,
                  revocationUrl: aiChat.delegation.tokenExchange.revocationUrl,
                  clientId: aiChat.delegation.tokenExchange.clientId,
                  clientSecret: aiChat.delegation.tokenExchange.clientSecret,
                  audience: aiChat.delegation.tokenExchange.audience,
                  timeoutMs: aiChat.delegation.tokenExchange.timeoutMs,
                  now: () => clock.now(),
                }),
                backstageTokenClient: new KeycloakBearerBackstageClient({
                  discovery,
                  timeoutMs: aiChat.delegation.tokenExchange.timeoutMs,
                  now: () => clock.now(),
                }),
                maxChainsPerUser: aiChat.delegation.maxChainsPerUser,
                maxDepth: aiChat.delegation.maxDepth,
                maxStepsPerChain: aiChat.delegation.maxStepsPerChain,
                defaultPlanTtlSeconds:
                  aiChat.delegation.defaults.planTtlSeconds,
                renewBeforeIdleSeconds:
                  aiChat.delegation.renewal.renewBeforeIdleSeconds,
                backstageTokenBufferSeconds:
                  aiChat.delegation.backstageTokenBufferSeconds,
                subDelegation: {
                  ...(aiChat.delegation.subDelegation.clientId &&
                    aiChat.delegation.subDelegation.clientSecret &&
                    aiChat.delegation.subDelegation.audience && {
                      client: {
                        clientId: aiChat.delegation.subDelegation.clientId,
                        clientSecret:
                          aiChat.delegation.subDelegation.clientSecret,
                        audience: aiChat.delegation.subDelegation.audience,
                      },
                    }),
                  scopes: aiChat.delegation.subDelegation.scopes,
                },
                toolCategories: aiChat.delegation.toolCategories,
                deny: aiChat.delegation.deny,
                upperBound: aiChat.delegation.upperBound,
                autoApprove: aiChat.delegation.autoApprove,
                circuitBreaker: aiChat.delegation.circuitBreaker,
                pendingActionTtlSeconds:
                  aiChat.delegation.pendingActions.ttlSeconds,
                ...(asyncTaskWatches && {
                  proactiveReport: {
                    enabled: aiChat.delegation.proactiveReport.enabled,
                    ssoSessionMaxSeconds:
                      aiChat.delegation.proactiveReport.ssoSessionMaxSeconds,
                    watchMaxAgeSeconds: aiChat.asyncTaskWatchdog.maxAgeSeconds,
                    rebuildStatusInput: (sourceId, taskId, taskIds) => {
                      const source = asyncSources.find(s => s.id === sourceId);
                      return source
                        ? statusInputOf(
                            {
                              taskId,
                              ids: taskIds,
                            } as unknown as AsyncTaskSnapshot,
                            source,
                          )
                        : undefined;
                    },
                  },
                }),
                resolveDelegatedPrincipal: async (delegationId, signal) => {
                  const resolver = host.delegation?.identityResolver;
                  if (!resolver) {
                    throw new Error('Delegation identity resolver unavailable');
                  }
                  const resolved = await resolver.getBackstageUserToken(
                    delegationId,
                    signal,
                  );
                  const credentials = await auth.authenticate(resolved.token);
                  if (!auth.isPrincipal(credentials, 'user')) {
                    throw new Error(
                      'Delegated Backstage token did not authenticate as a user principal',
                    );
                  }
                  const info = await userInfo.getUserInfo(credentials);
                  return {
                    userRef: info.userEntityRef,
                    ownershipRefs: info.ownershipEntityRefs,
                    credentials,
                    credentialsExpireAt: resolved.expiresAt.toISOString(),
                    delegated: true,
                  };
                },
                ...(writeQuota && { writeQuota }),
              },
            }),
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
                  asyncSources.map(source => [
                    source.id,
                    source.refresh.timeoutMs,
                  ]),
                );
                return (sourceId: string) => bySource.get(sourceId);
              })(),
              ...(asyncTaskWatches &&
                (() => {
                  const checker = createWatchdogStatusChecker({
                    getOwnServiceCredentials: () =>
                      auth.getOwnServiceCredentials(),
                    refresh: args => asyncTools.refresh(args),
                    actionsListCache: watchdogActionsListCache,
                  });
                  return {
                    watchdog: {
                      watches: asyncTaskWatches,
                      settings: aiChat.asyncTaskWatchdog,
                      beginTick: checker.beginTick,
                      checkStatus: checker.checkStatus,
                    },
                  };
                })()),
            },
          }),
        });
        hostRef.current = host;
        if (
          aiChat.delegation.active &&
          aiChat.delegation.proactiveReport.enabled &&
          !asyncTaskWatches
        ) {
          logger.warn(
            'aiChat.delegation.proactiveReport.enabled is true, but the async task watchdog is off or no async task source is configured; proactive reports will not be issued',
          );
        }
        if (aiChat.delegation.enabled && !aiChat.delegation.active) {
          logger.warn(
            aiChat.delegation.disabledReason ??
              'aiChat.delegation.enabled is true, but delegation prerequisites are not met; delegation will remain inactive',
          );
        }
        // Before shutdown, not at the shutdown of the plugin: by then the
        // HTTP routers of the plugins answer 503, so a notice sent through
        // the Notifications backend would be refused. The listener is
        // released here too, so a test that replaces `shutdown` still drops
        // the connection.
        rootLifecycle.addBeforeShutdownHook(async () => {
          await cancelSignal.close();
          await host.supervisor.shutdown();
        });
        // After in-flight runs are stopped, close MCP clients and stdio children.
        rootLifecycle.addShutdownHook(() => toolGateway.close());
        await scheduler.scheduleTask({
          id: 'ai-chat-expire-stale-runs',
          frequency: EXPIRE_STALE_RUNS_EVERY,
          timeout: { seconds: 30 },
          fn: async () => {
            await host.useCases.expireStaleRuns.execute();
          },
        });

        if (host.useCases.pollAsyncTaskWatches) {
          const pollWatches = host.useCases.pollAsyncTaskWatches;
          const intervalSeconds = aiChat.asyncTaskWatchdog.intervalSeconds;
          await scheduler.scheduleTask({
            id: 'ai-chat-watch-async-tasks',
            scope: 'global',
            frequency: { seconds: intervalSeconds },
            timeout: { seconds: Math.max(30, intervalSeconds) },
            fn: async () => {
              await pollWatches.execute();
            },
          });
        }

        if (host.useCases.renewDelegations) {
          const renewDelegations = host.useCases.renewDelegations;
          const intervalSeconds = aiChat.delegation.renewal.intervalSeconds;
          await scheduler.scheduleTask({
            id: 'ai-chat-renew-delegations',
            scope: 'global',
            frequency: { seconds: intervalSeconds },
            timeout: { seconds: Math.max(30, intervalSeconds) },
            fn: async abortSignal => {
              await renewDelegations.execute(abortSignal);
            },
          });
        }

        if (host.useCases.dispatchDelegations) {
          const dispatchDelegations = host.useCases.dispatchDelegations;
          const intervalSeconds =
            aiChat.delegation.scheduler.dispatchIntervalSeconds;
          await scheduler.scheduleTask({
            id: 'ai-chat-dispatch-delegations',
            scope: 'global',
            frequency: { seconds: intervalSeconds },
            timeout: { seconds: Math.max(30, intervalSeconds) },
            fn: async abortSignal => {
              await dispatchDelegations.execute(abortSignal);
            },
          });
        }

        await scheduler.scheduleTask({
          id: 'ai-chat-purge-unused-attachments',
          frequency: PURGE_ATTACHMENTS_EVERY,
          timeout: { minutes: 5 },
          fn: async () => {
            const deleted =
              await host.useCases.purgeUnusedAttachments.execute();
            if (deleted > 0) {
              logger.info(`AI chat deleted ${deleted} unused images`);
            }
          },
        });

        await scheduler.scheduleTask({
          id: 'ai-chat-purge-expired-sessions',
          frequency: PURGE_EXPIRED_SESSIONS_EVERY,
          timeout: { minutes: 5 },
          fn: async () => {
            const deleted = await host.useCases.purgeExpiredSessions.execute();
            if (deleted > 0) {
              logger.info(
                `AI chat deleted ${deleted} session(s) past the retention of ${
                  aiChat.retentionDays
                } day(s)${
                  aiChat.expiredSessions.store === 's3'
                    ? ', each kept in the object store first'
                    : ''
                }`,
              );
            }
          },
        });

        const configuredAgents = await catalog.listAgents();
        const requireOwnershipClaim =
          config.getOptionalBoolean('auth.omitIdentityTokenOwnershipClaim') ===
          false;
        httpRouter.use(
          createRouter({
            principal: req =>
              principalFromRequest(
                req,
                { httpAuth, userInfo, auth },
                { requireOwnershipClaim },
              ),
            useCases: host.useCases,
            inputConfig: inputConfigOf({
              images: {
                enabled: aiChat.llm.images,
                maxPerMessage: aiChat.input.images.maxPerMessage,
                maxBytes: aiChat.input.images.maxBytes,
                maxBytesPerInput: aiChat.input.images.maxBytesPerInput,
                maxPendingPerSession: aiChat.input.images.maxPendingPerSession,
              },
              insertMaxPerRun: aiChat.input.insertMaxPerRun,
              queueMaxMessages: aiChat.input.queueMaxMessages,
              references: aiChat.input.references,
              quickPrompts: aiChat.quickPrompts,
              context: { tokenBudget: aiChat.context.tokenBudget },
              models: host.models.list(),
              agentModels: host.models.agentModelsOf(configuredAgents),
              defaultAgentId: catalog.defaultAgentId(),
              pageSnapshot: aiChat.input.pageSnapshot,
              tokenExchange: { enabled: tokenExchange.enabled },
              allowAutoApproveTasks: asyncSources.some(
                source => source.allowAutoApprove === true,
              ),
              directStarts: asyncSources.flatMap(source =>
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
                enabled:
                  harnessExtensions.hasContextProvider('personal-memory'),
              },
              ...(aiChat.delegation.active && {
                delegation: { enabled: true },
              }),
            }),
            logger,
          }),
        );
        const endpoint = aiChat.llm.baseUrl
          ? ` at ${urlForLog(aiChat.llm.baseUrl)}`
          : '';
        logger.info(
          `AI chat uses the model ${aiChat.llm.model} (${aiChat.llm.provider})${endpoint}`,
        );
      },
    });
  },
});

function asLanguageModel(value: unknown, provider: string): LanguageModel {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { doStream?: unknown }).doStream !== 'function'
  ) {
    throw new InputError(
      `model provider ${provider} must return an AI SDK language model`,
    );
  }
  return value as LanguageModel;
}
