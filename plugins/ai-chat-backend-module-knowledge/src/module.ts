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
  createBackendModule,
  resolvePackagePath,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { DEFAULT_MAX_SECTION_CHARS, registerKnowledgeActions } from './actions';
import { DEFAULT_CHUNK_TOKEN_LIMIT } from './chunking/markdownChunker';
import {
  OpenAiCompatibleEmbeddingClient,
  type EmbeddingClient,
} from './embedding/EmbeddingClient';
import {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  assertPostgresDatabase,
  ensurePgVectorSchema,
} from './store/PgKnowledgeStore';
import { DEFAULT_STRONG_SIGNAL_RATIO } from './store/rrf';
import { KnowledgeSyncer } from './sync/KnowledgeSyncer';

const DEFAULT_SYNC_INTERVAL_SECONDS = 300;
const DEFAULT_TOP_N = 20;
const DEFAULT_EMBEDDING_TIMEOUT_SECONDS = 30;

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

function readPositiveNumber(
  value: number | undefined,
  defaultValue: number,
  key: string,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `Invalid config ${key}: expected a positive number, got ${value}`,
    );
  }
  return value;
}

/**
 * Optional Backstage backend module for `ai-chat` that indexes TechDocs and
 * Catalog entities into PostgreSQL and registers `knowledge.search`,
 * `knowledge.get_doc_outline`, and `knowledge.read_section` actions.
 *
 * @public
 */
export const aiChatKnowledgeModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'knowledge',
  register(env) {
    env.registerInit({
      deps: {
        database: coreServices.database,
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        scheduler: coreServices.scheduler,
        auth: coreServices.auth,
        discovery: coreServices.discovery,
        catalog: catalogServiceRef,
        actionsRegistry: actionsRegistryServiceRef,
      },
      async init({
        database,
        logger,
        config,
        scheduler,
        auth,
        discovery,
        catalog,
        actionsRegistry,
      }) {
        const db = await database.getClient();
        assertPostgresDatabase(db);

        const migrationsDir = resolvePackagePath(
          '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
          'migrations',
        );
        await db.migrate.latest({
          directory: migrationsDir,
          tableName: KNOWLEDGE_MIGRATIONS_TABLE,
        });

        const knowledgeConfig = config.getOptionalConfig('aiChat.knowledge');
        const syncIntervalSeconds = readPositiveInt(
          knowledgeConfig?.getOptionalNumber('syncIntervalSeconds'),
          DEFAULT_SYNC_INTERVAL_SECONDS,
          'aiChat.knowledge.syncIntervalSeconds',
        );
        const strongSignalRatio = readPositiveNumber(
          knowledgeConfig?.getOptionalNumber('strongSignalRatio'),
          DEFAULT_STRONG_SIGNAL_RATIO,
          'aiChat.knowledge.strongSignalRatio',
        );
        const topN = readPositiveInt(
          knowledgeConfig?.getOptionalNumber('topN'),
          DEFAULT_TOP_N,
          'aiChat.knowledge.topN',
        );
        const chunkTokenLimit = readPositiveInt(
          knowledgeConfig?.getOptionalNumber('chunkTokenLimit'),
          DEFAULT_CHUNK_TOKEN_LIMIT,
          'aiChat.knowledge.chunkTokenLimit',
        );
        const maxSectionChars = readPositiveInt(
          knowledgeConfig?.getOptionalNumber('maxSectionChars'),
          DEFAULT_MAX_SECTION_CHARS,
          'aiChat.knowledge.maxSectionChars',
        );

        let embeddingClient: EmbeddingClient | undefined;
        const embeddingConfig = knowledgeConfig?.getOptionalConfig('embedding');
        if (embeddingConfig) {
          const baseUrl = embeddingConfig.getString('baseUrl').trim();
          if (!/^https?:\/\//i.test(baseUrl)) {
            throw new Error(
              `Invalid config aiChat.knowledge.embedding.baseUrl: must start with http:// or https://`,
            );
          }
          const model = embeddingConfig.getString('model').trim();
          if (!model) {
            throw new Error(
              'Invalid config aiChat.knowledge.embedding.model: must be a non-empty string',
            );
          }
          const dimensions = readPositiveInt(
            embeddingConfig.getNumber('dimensions'),
            0,
            'aiChat.knowledge.embedding.dimensions',
          );
          const sendDimensions =
            embeddingConfig.getOptionalBoolean('sendDimensions') ?? false;
          const apiKey = embeddingConfig.getOptionalString('apiKey');
          const timeoutSeconds = readPositiveInt(
            embeddingConfig.getOptionalNumber('timeoutSeconds'),
            DEFAULT_EMBEDDING_TIMEOUT_SECONDS,
            'aiChat.knowledge.embedding.timeoutSeconds',
          );

          await ensurePgVectorSchema(db, dimensions);
          embeddingClient = new OpenAiCompatibleEmbeddingClient({
            baseUrl,
            model,
            dimensions,
            sendDimensions,
            apiKey,
            timeoutSeconds,
          });
        }

        const store = new PgKnowledgeStore({
          db,
          strongSignalRatio,
          topN,
          embeddingClient,
          logger,
        });

        registerKnowledgeActions({
          actionsRegistry,
          store,
          catalog,
          maxSectionChars,
        });

        const syncer = new KnowledgeSyncer({
          store,
          catalog,
          auth,
          discovery,
          logger,
          chunkTokenLimit,
        });

        await scheduler.scheduleTask({
          id: 'ai-chat-knowledge-sync',
          frequency: { seconds: syncIntervalSeconds },
          timeout: { seconds: Math.max(60, syncIntervalSeconds) },
          fn: async () => {
            const summary = await syncer.syncOnce();
            logger.info(
              `Knowledge sync completed: indexed=${summary.indexedDocs} skipped=${summary.skippedDocs} deleted=${summary.deletedDocs}`,
            );
          },
        });
      },
    });
  },
});
