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
  readProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { registerMemoryActions } from './actions';
import {
  DEFAULT_CORE_MAX_CHARS,
  DEFAULT_SHORT_TERM_SEARCH_LIMIT,
  createMemoryContextProvider,
} from './context/memoryContextProvider';
import { createRepoMemoryContextProvider } from './repo/repoMemoryProvider';
import {
  MemoryExtractionWorker,
  PgExtractionQueue,
} from './extraction/ExtractionQueue';
import {
  AiChatModelMemoryExtractor,
  HeuristicMemoryExtractor,
  OpenAiCompatibleMemoryExtractor,
  normalizeExtractionInstructions,
  type MemoryExtractor,
} from './extraction/MemoryExtractor';
import {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
  type MemoryTextGenerator,
} from './extraction/textGenerator';
import {
  DEFAULT_ORGANIZE_TIMEOUT_SECONDS,
  LlmMemoryOrganizer,
} from './organize/MemoryOrganizer';
import { createMemoryRouter } from './router';
import {
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
} from './store/MemoryStore';
import {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
} from './store/PgMemoryStore';

const DEFAULT_EXTRACTION_INTERVAL_SECONDS = 60;
const DEFAULT_EXTRACTION_TIMEOUT_SECONDS = 30;

function readPositiveInt(
  value: number | undefined,
  defaultValue: number,
  key: string,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `Invalid config ${key}: expected a positive integer, got ${value}`,
    );
  }
  return value;
}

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

        const memConfig = config.getOptionalConfig('aiChat.memory');
        const maxMemoriesPerUser = readPositiveInt(
          memConfig?.getOptionalNumber('maxMemoriesPerUser'),
          DEFAULT_MAX_MEMORIES_PER_USER,
          'aiChat.memory.maxMemoriesPerUser',
        );
        const shortTermTtlDays = readPositiveInt(
          memConfig?.getOptionalNumber('shortTermTtlDays'),
          DEFAULT_SHORT_TERM_TTL_DAYS,
          'aiChat.memory.shortTermTtlDays',
        );
        const promotionThreshold = readPositiveInt(
          memConfig?.getOptionalNumber('promotionThreshold'),
          DEFAULT_PROMOTION_THRESHOLD,
          'aiChat.memory.promotionThreshold',
        );
        const coreMaxChars = readPositiveInt(
          memConfig?.getOptionalNumber('coreMaxChars'),
          DEFAULT_CORE_MAX_CHARS,
          'aiChat.memory.coreMaxChars',
        );
        const shortTermSearchLimit = readPositiveInt(
          memConfig?.getOptionalNumber('shortTermSearchLimit'),
          DEFAULT_SHORT_TERM_SEARCH_LIMIT,
          'aiChat.memory.shortTermSearchLimit',
        );
        const extractionIntervalSeconds = readPositiveInt(
          memConfig?.getOptionalNumber('extractionIntervalSeconds'),
          DEFAULT_EXTRACTION_INTERVAL_SECONDS,
          'aiChat.memory.extractionIntervalSeconds',
        );
        const organizeTimeoutSeconds = readPositiveInt(
          memConfig?.getOptionalNumber('organizeTimeoutSeconds'),
          DEFAULT_ORGANIZE_TIMEOUT_SECONDS,
          'aiChat.memory.organizeTimeoutSeconds',
        );
        const extractionInstructions = normalizeExtractionInstructions(
          memConfig?.getOptionalString('extractionInstructions'),
          'config aiChat.memory.extractionInstructions',
        );

        let extractor: MemoryExtractor = new HeuristicMemoryExtractor();
        // Organize uses `extractionModel` when configured, otherwise falls back
        // to the default `aiChat.llm` managed model without changing background
        // extraction's local heuristic default.
        let organizeTextGenerator: MemoryTextGenerator =
          new AiChatModelTextGenerator({
            models: models.getModelsHandle(),
            timeoutSeconds: organizeTimeoutSeconds,
          });

        const modelConfig = memConfig?.getOptionalConfig('extractionModel');
        if (modelConfig) {
          const rawModelId = modelConfig.getOptionalString('modelId');
          const modelId = rawModelId?.trim();
          if (rawModelId !== undefined && !modelId) {
            throw new Error(
              'Invalid config aiChat.memory.extractionModel.modelId: must be a non-empty string',
            );
          }
          const rawBaseUrl = modelConfig.getOptionalString('baseUrl')?.trim();
          const rawModel = modelConfig.getOptionalString('model')?.trim();
          const apiKey = modelConfig.getOptionalString('apiKey');
          const auth = readProviderAuthConfig(
            modelConfig,
            'aiChat.memory.extractionModel',
            apiKey,
          );
          const hasInline = Boolean(
            rawBaseUrl !== undefined ||
              rawModel !== undefined ||
              apiKey !== undefined ||
              auth !== undefined,
          );
          const timeoutSeconds = readPositiveInt(
            modelConfig.getOptionalNumber('timeoutSeconds'),
            DEFAULT_EXTRACTION_TIMEOUT_SECONDS,
            'aiChat.memory.extractionModel.timeoutSeconds',
          );

          if (modelId !== undefined && hasInline) {
            throw new Error(
              'Invalid config aiChat.memory.extractionModel: cannot set both modelId and inline baseUrl/model/apiKey/auth',
            );
          }

          if (modelId !== undefined || !hasInline) {
            // Delegate through ai-chat-backend's lazy models handle (default aiChat.llm or named modelId).
            const modelsHandle = models.getModelsHandle();
            extractor = new AiChatModelMemoryExtractor({
              models: modelsHandle,
              ...(modelId !== undefined && { modelId }),
              ...(extractionInstructions !== undefined && {
                extractionInstructions,
              }),
              timeoutSeconds,
            });
            organizeTextGenerator = new AiChatModelTextGenerator({
              models: modelsHandle,
              ...(modelId !== undefined && { modelId }),
              timeoutSeconds: organizeTimeoutSeconds,
            });
          } else {
            const baseUrl = (rawBaseUrl ?? '').trim();
            if (!/^https?:\/\//i.test(baseUrl)) {
              throw new Error(
                'Invalid config aiChat.memory.extractionModel.baseUrl: must start with http:// or https://',
              );
            }
            const model = (rawModel ?? '').trim();
            if (!model) {
              throw new Error(
                'Invalid config aiChat.memory.extractionModel.model: must be a non-empty string',
              );
            }
            extractor = new OpenAiCompatibleMemoryExtractor({
              baseUrl,
              model,
              apiKey,
              ...(auth !== undefined && { auth }),
              ...(extractionInstructions !== undefined && {
                extractionInstructions,
              }),
              timeoutSeconds,
            });
            organizeTextGenerator = new OpenAiCompatibleTextGenerator({
              baseUrl,
              model,
              apiKey,
              ...(auth !== undefined && { auth }),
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
          }),
        );

        harness.addContextProvider(
          createRepoMemoryContextProvider({
            catalog,
            urlReader,
            runItemsReader,
            logger,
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
