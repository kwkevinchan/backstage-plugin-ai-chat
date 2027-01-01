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

import express from 'express';
import {
  coreServices,
  createBackendModule,
  resolvePackagePath,
  type BackendFeature,
  type LoggerService,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import {
  aiChatHarnessExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
  type AiChatModelsHandle,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Knex } from 'knex';
import { registerMemoryActions } from './adapters/backstage/actions';
import { createRepoMemoryContextProvider } from './adapters/backstage/repoMemoryContext';
import { createMemoryRouter } from './adapters/http/router';
import {
  DeferredBackendMemoryEmbeddingClient,
  OpenAiCompatibleMemoryEmbeddingClient,
} from './adapters/model/embeddingClients';
import {
  AiChatModelMemoryExtractor,
  OpenAiCompatibleMemoryExtractor,
} from './adapters/model/memoryExtractors';
import {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
} from './adapters/model/textGenerators';
import { PgExtractionQueue } from './adapters/persistence/PgExtractionQueue';
import {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
} from './adapters/persistence/PgMemoryStore';
import { ensureMemoryPgVectorSchema } from './adapters/persistence/pgMemoryVectorSchema';
import { HeuristicMemoryExtractor } from './application/extraction/HeuristicMemoryExtractor';
import { MemoryExtractionWorker } from './application/extraction/MemoryExtractionWorker';
import { LlmMemoryOrganizer } from './application/organizeMemories';
import { createPersonalMemoryContextProviders } from './application/personalMemoryContext';
import type {
  MemoryEmbeddingClient,
  MemoryExtractor,
  MemoryStore,
  MemoryTextGenerator,
} from './application/ports';
import { readMemoryModuleConfig, type MemoryModuleConfig } from './config';

/**
 * Context passed to a custom `createStore` factory in
 * {@link CreateAiChatMemoryModuleOptions}.
 *
 * @public
 */
export interface CreateMemoryStoreContext {
  db: Knex;
  config: MemoryModuleConfig;
  logger: LoggerService;
  embeddingClient?: MemoryEmbeddingClient;
}

/**
 * Options for {@link createAiChatMemoryModule}, allowing deployments to replace
 * the built-in PostgreSQL {@link MemoryStore} with an external memory service
 * without coupling store internals into `ai-chat-node` or `ai-chat-backend`.
 *
 * @public
 */
export interface CreateAiChatMemoryModuleOptions {
  /**
   * Optional factory returning a custom {@link MemoryStore}. When the returned
   * store declares `capabilities.managesLifecycle === true`, the built-in
   * PostgreSQL `expireAll()` lifecycle task is skipped.
   */
  createStore?: (
    context: CreateMemoryStoreContext,
  ) => MemoryStore | Promise<MemoryStore>;
}

/** Without `extractionModel`, extraction uses a local rule and no model. */
function createExtractor(
  config: MemoryModuleConfig,
  models: AiChatModelsHandle,
): MemoryExtractor {
  const { extractionModel, extractionInstructions, extractionPrompt } = config;
  if (!extractionModel) return new HeuristicMemoryExtractor();
  if (extractionModel.kind === 'managed') {
    // Delegate through ai-chat-backend's lazy models handle (default aiChat.llm or named modelId).
    return new AiChatModelMemoryExtractor({
      models,
      modelId: extractionModel.modelId,
      extractionInstructions,
      extractionPrompt,
      timeoutSeconds: extractionModel.timeoutSeconds,
    });
  }
  return new OpenAiCompatibleMemoryExtractor({
    baseUrl: extractionModel.baseUrl,
    model: extractionModel.model,
    apiKey: extractionModel.apiKey,
    auth: extractionModel.auth,
    extractionInstructions,
    extractionPrompt,
    timeoutSeconds: extractionModel.timeoutSeconds,
  });
}

/**
 * Organize uses `extractionModel` when configured, otherwise falls back to the
 * default `aiChat.llm` managed model without changing background extraction's
 * local heuristic default.
 */
function createOrganizeTextGenerator(
  config: MemoryModuleConfig,
  models: AiChatModelsHandle,
): MemoryTextGenerator {
  const { extractionModel, organizeTimeoutSeconds: timeoutSeconds } = config;
  if (extractionModel?.kind === 'inline') {
    return new OpenAiCompatibleTextGenerator({
      baseUrl: extractionModel.baseUrl,
      model: extractionModel.model,
      apiKey: extractionModel.apiKey,
      auth: extractionModel.auth,
      timeoutSeconds,
    });
  }
  return new AiChatModelTextGenerator({
    models,
    modelId: extractionModel?.modelId,
    timeoutSeconds,
  });
}

function createEmbeddingClient(
  config: MemoryModuleConfig,
  models: AiChatModelsHandle,
): MemoryEmbeddingClient | undefined {
  const { embedding } = config;
  if (!embedding) return undefined;
  if (embedding.kind === 'managed') {
    return new DeferredBackendMemoryEmbeddingClient({
      dimensions: embedding.dimensions,
      models,
      embeddingId: embedding.embeddingId,
    });
  }
  return new OpenAiCompatibleMemoryEmbeddingClient({
    baseUrl: embedding.baseUrl,
    model: embedding.model,
    dimensions: embedding.dimensions,
    sendDimensions: embedding.sendDimensions,
    apiKey: embedding.apiKey,
    auth: embedding.auth,
    timeoutSeconds: embedding.timeoutSeconds,
  });
}

/**
 * Creates the optional Backstage backend module for `ai-chat` personal memory
 * with optional external {@link MemoryStore} injection.
 *
 * @public
 */
export function createAiChatMemoryModule(
  options?: CreateAiChatMemoryModuleOptions,
): BackendFeature {
  return createBackendModule({
    pluginId: 'ai-chat',
    moduleId: 'memory',
    register(env) {
      env.registerInit({
        deps: {
          database: coreServices.database,
          logger: coreServices.logger,
          config: coreServices.rootConfig,
          scheduler: coreServices.scheduler,
          httpRouter: coreServices.httpRouter,
          httpAuth: coreServices.httpAuth,
          urlReader: coreServices.urlReader,
          catalog: catalogServiceRef,
          actionsRegistry: actionsRegistryServiceRef,
          harness: aiChatHarnessExtensionPoint,
          runItems: aiChatRunItemsExtensionPoint,
          models: aiChatModelsExtensionPoint,
        },
        async init({
          database,
          logger,
          config,
          scheduler,
          httpRouter,
          httpAuth,
          urlReader,
          catalog,
          actionsRegistry,
          harness,
          runItems,
          models,
        }) {
          const db = await database.getClient();
          assertPostgresMemoryDatabase(db);

          const migrationsDir = resolvePackagePath(
            '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
            'migrations',
          );
          await db.migrate.latest({
            directory: migrationsDir,
            tableName: MEMORY_MIGRATIONS_TABLE,
          });

          const parsedConfig = readMemoryModuleConfig(config, logger);
          const {
            maxMemoriesPerUser,
            shortTermTtlDays,
            promotionThreshold,
            coreMaxChars,
            shortTermSearchLimit,
            extractionIntervalSeconds,
            organizeTimeoutSeconds,
            personalNotice,
            repositoryNotice,
            embedding,
          } = parsedConfig;

          const modelsHandle = models.getModelsHandle();
          const extractor = createExtractor(parsedConfig, modelsHandle);
          const embeddingClient = createEmbeddingClient(
            parsedConfig,
            modelsHandle,
          );

          const organizer = new LlmMemoryOrganizer({
            textGenerator: createOrganizeTextGenerator(
              parsedConfig,
              modelsHandle,
            ),
            timeoutSeconds: organizeTimeoutSeconds,
          });

          let store: MemoryStore;
          if (options?.createStore) {
            store = await options.createStore({
              db,
              config: parsedConfig,
              logger,
              ...(embeddingClient && { embeddingClient }),
            });
          } else {
            if (embedding) {
              await ensureMemoryPgVectorSchema(
                db,
                embedding.dimensions,
                logger,
              );
            }
            store = new PgMemoryStore({
              db,
              maxMemoriesPerUser,
              shortTermTtlDays,
              promotionThreshold,
              ...(embeddingClient && { embeddingClient }),
              logger,
            });
          }
          const queue = new PgExtractionQueue(db);

          // Keep reader reference; do NOT await readRunItems during init.
          const runItemsReader = runItems.getRunItemsReader();

          const worker = new MemoryExtractionWorker({
            queue,
            store,
            runItemsReader,
            extractor,
            logger,
          });

          // onRunEnd only enqueues the run; extraction runs asynchronously via scheduler.
          harness.addHook('onRunEnd', async summary => {
            if (summary.status !== 'completed') return;
            if (summary.personalMemory === 'deny') return;
            try {
              await queue.enqueue({
                runId: summary.runId,
                sessionId: summary.sessionId,
                userRef: summary.userRef,
              });
            } catch (err) {
              logger.warn(
                `Failed to enqueue run ${
                  summary.runId
                } for memory extraction: ${String(err)}`,
              );
            }
          });

          const [coreProvider, recallProvider] =
            createPersonalMemoryContextProviders({
              store,
              runItemsReader,
              coreMaxChars,
              shortTermSearchLimit,
              maxMemoriesPerUser,
              ...(personalNotice !== undefined && { personalNotice }),
            });
          harness.addContextProvider(coreProvider);
          harness.addContextProvider(recallProvider);

          harness.addContextProvider(
            createRepoMemoryContextProvider({
              catalog,
              urlReader,
              runItemsReader,
              logger,
              ...(repositoryNotice !== undefined && { repositoryNotice }),
            }),
          );

          const mount = express.Router();
          mount.use(
            '/memories',
            createMemoryRouter({
              store,
              httpAuth,
              organizer,
              maxMemoriesPerUser,
              coreMaxChars,
              logger,
              requireOwnershipClaim:
                config.getOptionalBoolean(
                  'auth.omitIdentityTokenOwnershipClaim',
                ) === false,
            }),
          );
          httpRouter.use(mount);

          registerMemoryActions({ actionsRegistry, store });

          await scheduler.scheduleTask({
            id: 'ai-chat-memory-extraction',
            frequency: { seconds: extractionIntervalSeconds },
            timeout: { seconds: Math.max(60, extractionIntervalSeconds) },
            fn: async signal => {
              if (!store.capabilities.managesLifecycle && store.expireAll) {
                await store.expireAll();
              }
              const summary = await worker.processOnce(20, signal);
              await queue.purgeProcessed();
              if (summary.processed > 0 || summary.failed > 0) {
                logger.info(
                  `Memory extraction completed: processed=${summary.processed} stored=${summary.stored} failed=${summary.failed}`,
                );
              }
            },
          });
        },
      });
    },
  });
}

/**
 * Optional Backstage backend module for `ai-chat` that provides per-user
 * personal memory storage, lifecycle management, background extraction,
 * prefix Core + trailing Recall ContextProvider injection, `/memories` CRUD
 * HTTP endpoints, and `memory.list` / `memory.save` / `memory.update` /
 * `memory.delete` actions.
 *
 * @public
 */
export const aiChatMemoryModule = createAiChatMemoryModule();
