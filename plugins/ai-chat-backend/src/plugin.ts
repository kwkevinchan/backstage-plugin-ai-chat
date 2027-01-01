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
} from '@backstage/backend-plugin-api';
import {
  actionsRegistryServiceRef,
  actionsServiceRef,
  metricsServiceRef,
} from '@backstage/backend-plugin-api/alpha';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { planContextProvider } from '@kwkevinchan/ai-chat-harness';
import {
  aiChatConversationsExtensionPoint,
  aiChatDelegationExtensionPoint,
  aiChatHarnessExtensionPoint,
  aiChatMcpCredentialsExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
  aiChatTokenExchangeExtensionPoint,
  type DelegationWorkflowClient,
  type McpCredentialsProvider as NodeMcpCredentialsProvider,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { asyncTaskContextProvider } from './adapters/asyncTasks/syncSessionTasks';
import { taskDispatchCheck } from './application/asyncTasks/taskDispatch';
import { AiChatHarnessRegistry } from './adapters/backstage/AiChatHarnessRegistry';
import { AuditorAuditLog } from './adapters/backstage/AuditorAuditLog';
import { BackstageMetrics } from './adapters/backstage/BackstageMetrics';
import { CatalogEntityReader } from './adapters/backstage/CatalogEntityReader';
import { CatalogShareRecipients } from './adapters/backstage/CatalogShareRecipients';
import { registerConversationActions } from './adapters/backstage/conversationActions';
import { registerDeliverDelegationResultAction } from './adapters/backstage/deliverDelegationResultAction';
import { registerExcalidrawAction } from './adapters/backstage/excalidrawAction';
import {
  guestUserRefFromConfig,
  principalFromRequest,
} from './adapters/backstage/principalFromRequest';
import { createRouter } from './adapters/http';
import { KnexMcpOAuthStore } from './adapters/mcp/KnexMcpOAuthStore';
import { McpOAuthManager } from './adapters/mcp/McpOAuthManager';
import {
  createManagedModelsHandle,
  DeferredModelsHandle,
} from './adapters/model/DeferredModelsHandle';
import {
  DeferredRunItemsReader,
  isPostgres,
  KnexAsyncTaskIndex,
  KnexExternalThreadRepository,
  KnexModelCallLimiter,
  KnexModelInputLog,
  KnexQueuedMessageRepository,
  KnexRunItemsReader,
  KnexRunRepository,
  KnexWriteQuota,
  PgRunCancelSignal,
} from './adapters/persistence';
import { SystemClock, UuidGenerator } from './adapters/system';
import { dispatchAuth } from './adapters/tokenExchange/context';
import {
  BackstageConversations,
  DeferredAiChatConversations,
} from './adapters/conversations/BackstageConversations';
import { DeferredTokenExchangeHandle } from './adapters/tokenExchange/DeferredTokenExchangeHandle';
import { ToolLoadingMissWarner } from './adapters/tools/ToolLoadingMissWarner';
import {
  DEFAULT_MODEL_ID,
  entityContextProvider,
  RunTelemetry,
  ToolsetScope,
  userContextProvider,
} from './application';
import {
  DelegatingExpiredRunNotifier,
  DelegatingNotifier,
  NoopRunCancelSignal,
} from './application/ports';
import { readAiChatConfig } from './config';
import { warnOfUnmarkedDcrTokens } from './config/delegation';
import { readMcpConfig } from './config/mcp';
import { urlForLog } from './config/safeUrl';
import type { Principal } from './domain';
import { createHost, type Host } from './host';
import { aiChatNotificationsExtensionPoint } from './notifications';
import { aiChatSignalsExtensionPoint } from './signalsExtensionPoint';
import { wireAccess } from './wiring/access';
import { wireAgentCatalog } from './wiring/agents';
import {
  asyncTaskPollingPorts,
  wireAsyncTaskTools,
  wireDispatch,
} from './wiring/asyncTasks';
import { wireDelegation } from './wiring/delegation';
import { wireEmbeddingClients } from './wiring/embeddings';
import { wireInputConfig } from './wiring/inputConfig';
import {
  modelSettingsOf,
  modelTables,
  wireModelClients,
} from './wiring/models';
import { scheduleTasks } from './wiring/schedules';
import { hostSettings } from './wiring/settings';
import { wireSkills } from './wiring/skills';
import {
  openDatabase,
  wireExpiredSessions,
  wireStores,
} from './wiring/storage';
import { createToolGateway } from './wiring/tools';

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
    env.registerExtensionPoint(aiChatNotificationsExtensionPoint, {
      setExpiredRunNotifier(next) {
        expiredRunNotifier.use(next);
      },
    });
    const harnessExtensions = new AiChatHarnessRegistry();
    env.registerExtensionPoint(aiChatHarnessExtensionPoint, harnessExtensions);
    const runItems = new DeferredRunItemsReader();
    env.registerExtensionPoint(aiChatRunItemsExtensionPoint, {
      getRunItemsReader: () => runItems,
    });
    const conversations = new DeferredAiChatConversations();
    env.registerExtensionPoint(aiChatConversationsExtensionPoint, {
      getConversations: () => conversations,
    });
    const modelsHandle = new DeferredModelsHandle();
    env.registerExtensionPoint(aiChatModelsExtensionPoint, {
      getModelsHandle: () => modelsHandle,
    });
    let delegationWorkflowClient: DelegationWorkflowClient | undefined;
    env.registerExtensionPoint(aiChatDelegationExtensionPoint, {
      setWorkflowClient(client) {
        delegationWorkflowClient = client;
      },
    });
    let mcpCredentialsProvider: NodeMcpCredentialsProvider | undefined;
    let mcpPersonalServers: ReadonlySet<string> | undefined;
    env.registerExtensionPoint(aiChatMcpCredentialsExtensionPoint, {
      setCredentialsProvider(provider, options) {
        mcpCredentialsProvider = provider;
        mcpPersonalServers =
          options?.personalServers && options.personalServers.length > 0
            ? new Set(options.personalServers)
            : undefined;
      },
    });
    const tokenExchangeHandle = new DeferredTokenExchangeHandle();
    env.registerExtensionPoint(aiChatTokenExchangeExtensionPoint, {
      getTokenExchangeHandle: () => tokenExchangeHandle,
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
        const hostRef: { current?: Host } = {};
        registerExcalidrawAction(actionsRegistry);
        registerDeliverDelegationResultAction({
          actionsRegistry,
          auth,
          userInfo,
          getService: () => hostRef.current?.delegation,
        });

        const aiChat = readAiChatConfig(config);
        warnOfUnmarkedDcrTokens(config, logger);
        if (aiChat.conversations.mcpActions.enabled) {
          registerConversationActions({
            actionsRegistry,
            auth,
            conversations,
            settings: aiChat.conversations.mcpActions,
            appBaseUrl: config.getString('app.baseUrl'),
          });
        }
        tokenExchangeHandle.setDefaults(aiChat.tokenExchange);
        const mcp = readMcpConfig(config);
        const skills = await wireSkills({
          aiChat,
          extensions: harnessExtensions,
          catalogService,
          urlReader,
          logger,
        });
        const configuredModels = modelSettingsOf(aiChat, harnessExtensions);
        const catalog = await wireAgentCatalog({
          config,
          aiChat,
          extensions: harnessExtensions,
          skills,
          modelIds: new Set([
            ...configuredModels.keys(),
            ...harnessExtensions.modelClients().keys(),
          ]),
          logger,
        });

        const db = await openDatabase(database);
        runItems.connect(new KnexRunItemsReader(db));
        const clock = new SystemClock();
        const ids = new UuidGenerator();
        const telemetry = new RunTelemetry(
          new BackstageMetrics(metrics),
          logger,
        );
        const isTaskDispatch = taskDispatchCheck({
          sources: aiChat.asyncTasks.sources,
          runtimes: harnessExtensions.agentRuntimes(),
        });
        const { items, attachments, sessions, shares } = wireStores({
          isTaskDispatch,
          db,
          aiChat,
          clock,
          ids,
          telemetry,
          logger,
        });
        const entities = new CatalogEntityReader(catalogService);
        const access = wireAccess({
          config,
          aiChat,
          permissions,
          permissionsRegistry,
          sessions,
          shares,
          agents: catalog,
        });

        const { model, models } = wireModelClients(
          configuredModels,
          harnessExtensions,
        );
        modelsHandle.connect(
          createManagedModelsHandle({
            models: new Map([[DEFAULT_MODEL_ID, model], ...models]),
            embeddings: wireEmbeddingClients(aiChat, harnessExtensions),
          }),
        );
        const modelTable = modelTables(configuredModels);

        const audit = new AuditorAuditLog(auditor);
        const toolsetScope = new ToolsetScope({
          sessions,
          agents: catalog,
          access,
        });
        const toolGatewayRef: {
          current?: ReturnType<typeof createToolGateway>;
        } = {};
        const mcpOAuth = new McpOAuthManager({
          servers: mcp.servers,
          oauth: mcp.oauth,
          store: mcp.oauth
            ? new KnexMcpOAuthStore(db, mcp.oauth.encryptionKey)
            : undefined,
          logger,
          onCloseUserConnection: (serverId, userRef) =>
            toolGatewayRef.current?.closeForUser(serverId, userRef) ??
            Promise.resolve(),
        });
        const combinedPersonalServers = new Set<string>([
          ...(mcpPersonalServers ?? []),
          ...mcpOAuth.oauthServerIds(),
        ]);
        const toolGateway = createToolGateway({
          actions,
          catalog,
          logger,
          enabledToolsets: ctx =>
            toolsetScope.offered({
              sessionId: ctx.sessionId,
              principal: ctx.principal as Principal,
            }),
          maxOutputChars: aiChat.maxToolOutputChars,
          toolOutput: aiChat.toolOutput,
          ...(aiChat.writesPerMinute !== undefined && {
            writeQuota: {
              quota: new KnexWriteQuota(db),
              perMinute: aiChat.writesPerMinute,
              clock,
            },
          }),
          mcp,
          maxEndpoints: mcp.maxEndpoints,
          endpointIdleMs: mcp.endpointIdleMs,
          credentials:
            mcpOAuth.oauthServerIds().size > 0 || mcpCredentialsProvider
              ? (serverId, ctx, signal) => {
                  const userRef = (ctx.principal as Principal).userRef;
                  if (mcpOAuth.isOAuthServer(serverId)) {
                    return mcpOAuth.getCredentialsForUser(serverId, userRef);
                  }
                  return mcpCredentialsProvider?.({
                    serverId,
                    userRef,
                    idpToken: dispatchAuth.current()?.idpToken,
                    signal,
                  });
                }
              : undefined,
          personalServers:
            combinedPersonalServers.size > 0
              ? combinedPersonalServers
              : undefined,
          onUnauthorized:
            mcpOAuth.oauthServerIds().size > 0
              ? (serverId, userRef, failedAccessToken) =>
                  mcpOAuth.isOAuthServer(serverId)
                    ? mcpOAuth.refreshOnUnauthorized(
                        serverId,
                        userRef,
                        failedAccessToken,
                      )
                    : Promise.resolve(undefined)
              : undefined,
          audit,
          toolLoadingWarner: new ToolLoadingMissWarner({
            global: aiChat.toolLoading,
            modelOverrides: modelTable.toolLoading,
            expectMcp: mcp.servers.length > 0,
            logger,
          }),
        });
        toolGatewayRef.current = toolGateway;
        const runs = new KnexRunRepository(db, clock, ids, {
          runsPerUser: aiChat.runsPerUser,
          approvalTimeoutSeconds: aiChat.approvalTimeoutSeconds,
        });
        const dispatch = wireDispatch({ aiChat, discovery, auth, logger });
        const asyncTools = wireAsyncTaskTools({
          inner: toolGateway.gateway,
          dispatch,
          items,
          audit,
          clock,
          agents: catalog,
          logger,
        });
        const cancelSignal = isPostgres(db)
          ? new PgRunCancelSignal(db, logger)
          : new NoopRunCancelSignal();
        const delegation = wireDelegation({
          aiChat,
          workflowClient: delegationWorkflowClient,
          db,
          clock,
          catalogService,
          auth,
          logger,
        });

        const { crossSession } = aiChat.conversations;
        const host = createHost({
          ...hostSettings(config, aiChat),
          ...(crossSession.enabled && {
            crossSession: {
              ...crossSession,
              appBaseUrl: config.getString('app.baseUrl'),
            },
          }),
          items,
          sessions,
          runs,
          queue: new KnexQueuedMessageRepository(db, clock, ids, {
            runsPerUser: aiChat.runsPerUser,
          }),
          shares,
          modelInputs: new KnexModelInputLog(db, clock),
          externalThreads: new KnexExternalThreadRepository(db),
          asyncTaskIndex: new KnexAsyncTaskIndex(db, clock),
          isTaskDispatch,
          agentRuntimes: harnessExtensions.agentRuntimes(),
          access,
          attachments,
          entities,
          agents: catalog,
          tools: asyncTools ?? toolGateway.gateway,
          model,
          models,
          modelMetadata: modelTable.metadata,
          rateLimits: {
            limiter: new KnexModelCallLimiter(db),
            requestsPerMinute: modelTable.requestsPerMinute,
          },
          maxRetries: modelTable.maxRetries,
          audit,
          clock,
          ids,
          logger,
          telemetry,
          dispatch,
          expiredSessions: wireExpiredSessions(db, aiChat, telemetry),
          recipients: new CatalogShareRecipients(
            catalogService,
            aiChat.sharing.recipients,
          ),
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
                        sources: dispatch.sources,
                        logger,
                        now: () => clock.now(),
                      }),
                    ]
                  : []),
              ],
              builtInSkillProviders: skills.providers,
              staticSkillIds: skills.staticIds,
              toolOutput: aiChat.toolOutput,
            }),
            skills: skills.skills,
          },
          notifier,
          expiredRunNotifier,
          cancelSignal,
          approvalTimeoutSeconds: aiChat.approvalTimeoutSeconds,
          delegation,
          ...(asyncTools && {
            asyncTasks: asyncTaskPollingPorts(
              asyncTools,
              dispatch.sources,
              clock,
            ),
          }),
        });
        hostRef.current = host;

        rootLifecycle.addBeforeShutdownHook(async () => {
          await cancelSignal.close();
          await host.supervisor.shutdown();
        });
        rootLifecycle.addShutdownHook(() => toolGateway.close());
        await scheduleTasks({
          scheduler,
          useCases: host.useCases,
          aiChat,
          logger,
        });

        const configuredAgents = await catalog.listAgents();
        const requireOwnershipClaim =
          config.getOptionalBoolean('auth.omitIdentityTokenOwnershipClaim') ===
          false;
        const guestUserRef = guestUserRefFromConfig(config);
        // Browser OAuth redirect from the IdP cannot attach a Backstage Bearer
        // header. Both callbacks check the single-use 256-bit PKCE state. The
        // delegation callback then checks the owner of the new token; the MCP
        // callback checks the user cookie that the start of the flow set.
        conversations.connect(
          new BackstageConversations({
            conversations: host.useCases.conversations,
            auth,
            userInfo,
            guestUserRef,
          }),
        );
        httpRouter.addAuthPolicy({
          path: '/delegations/oauth/callback',
          allow: 'unauthenticated',
        });
        httpRouter.addAuthPolicy({
          path: '/mcp/oauth/callback',
          allow: 'unauthenticated',
        });
        httpRouter.use(
          createRouter({
            principal: req =>
              principalFromRequest(
                req,
                { httpAuth, userInfo, auth },
                { requireOwnershipClaim, guestUserRef },
              ),
            useCases: host.useCases,
            mcpOAuth,
            browserSignIn: {
              remember: async res => {
                await httpAuth.issueUserCookie(res);
              },
              userRef: async req => {
                try {
                  const credentials = await httpAuth.credentials(req, {
                    allow: ['user'],
                    allowLimitedAccess: true,
                  });
                  return credentials.principal.userEntityRef;
                } catch {
                  return undefined;
                }
              },
            },
            inputConfig: wireInputConfig({
              aiChat,
              models: host.models,
              agents: configuredAgents,
              defaultAgentId: catalog.defaultAgentId(),
              extensions: harnessExtensions,
              delegationActive: delegation !== undefined,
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
