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
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import {
  aiChatHarnessExtensionPoint,
  aiChatModelsExtensionPoint,
  aiChatRunItemsExtensionPoint,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { registerMemoryActions } from './actions';
import { readMemoryModuleConfig } from './config';
import { createMemoryContextProvider } from './context/memoryContextProvider';
import { createRepoMemoryContextProvider } from './repo/repoMemoryProvider';
import {
  MemoryExtractionWorker,
  PgExtractionQueue,
} from './extraction/ExtractionQueue';
import {
  AiChatModelMemoryExtractor,
  HeuristicMemoryExtractor,
  OpenAiCompatibleMemoryExtractor,
  type MemoryExtractor,
} from './extraction/MemoryExtractor';
import {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
  type MemoryTextGenerator,
} from './extraction/textGenerator';
import { LlmMemoryOrganizer } from './organize/MemoryOrganizer';
import { createMemoryRouter } from './router';
import {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
} from './store/PgMemoryStore';

/**
 * Optional Backstage backend module for `ai-chat` that provides per-user
 * personal memory storage, lifecycle management, background extraction,
 * ContextProvider injection, `/memories` CRUD HTTP endpoints, and
 * `memory.list` / `memory.save` / `memory.update` / `memory.delete` actions.
 *
 * @public
 */
export const aiChatMemoryModule = createBackendModule({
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
          extractionInstructions,
          extractionPrompt,
          extractionModel,
        } = parsedConfig;

        let extractor: MemoryExtractor = new HeuristicMemoryExtractor();
        // Organize uses `extractionModel` when configured, otherwise falls back
        // to the default `aiChat.llm` managed model without changing background
        // extraction's local heuristic default.
        let organizeTextGenerator: MemoryTextGenerator =
          new AiChatModelTextGenerator({
            models: models.getModelsHandle(),
            timeoutSeconds: organizeTimeoutSeconds,
          });

        if (extractionModel) {
          if (extractionModel.kind === 'managed') {
            // Delegate through ai-chat-backend's lazy models handle (default aiChat.llm or named modelId).
            const modelsHandle = models.getModelsHandle();
            extractor = new AiChatModelMemoryExtractor({
              models: modelsHandle,
              ...(extractionModel.modelId !== undefined && {
                modelId: extractionModel.modelId,
              }),
              ...(extractionInstructions !== undefined && {
                extractionInstructions,
              }),
              ...(extractionPrompt !== undefined && {
                extractionPrompt,
              }),
              timeoutSeconds: extractionModel.timeoutSeconds,
            });
            organizeTextGenerator = new AiChatModelTextGenerator({
              models: modelsHandle,
              ...(extractionModel.modelId !== undefined && {
                modelId: extractionModel.modelId,
              }),
              timeoutSeconds: organizeTimeoutSeconds,
            });
          } else {
            extractor = new OpenAiCompatibleMemoryExtractor({
              baseUrl: extractionModel.baseUrl,
              model: extractionModel.model,
              apiKey: extractionModel.apiKey,
              ...(extractionModel.auth !== undefined && {
                auth: extractionModel.auth,
              }),
              ...(extractionInstructions !== undefined && {
                extractionInstructions,
              }),
              ...(extractionPrompt !== undefined && {
                extractionPrompt,
              }),
              timeoutSeconds: extractionModel.timeoutSeconds,
            });
            organizeTextGenerator = new OpenAiCompatibleTextGenerator({
              baseUrl: extractionModel.baseUrl,
              model: extractionModel.model,
              apiKey: extractionModel.apiKey,
              ...(extractionModel.auth !== undefined && {
                auth: extractionModel.auth,
              }),
              timeoutSeconds: organizeTimeoutSeconds,
            });
          }
        }

        const organizer = new LlmMemoryOrganizer({
          textGenerator: organizeTextGenerator,
          timeoutSeconds: organizeTimeoutSeconds,
        });

        const store = new PgMemoryStore({
          db,
          maxMemoriesPerUser,
          shortTermTtlDays,
          promotionThreshold,
        });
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

        harness.addContextProvider(
          createMemoryContextProvider({
            store,
            runItemsReader,
            coreMaxChars,
            shortTermSearchLimit,
            maxMemoriesPerUser,
            ...(personalNotice !== undefined && { personalNotice }),
          }),
        );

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
