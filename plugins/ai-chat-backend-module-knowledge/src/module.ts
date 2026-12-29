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
import { aiChatModelsExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { registerKnowledgeActions } from './adapters/backstage/actions';
import {
  DeferredBackendEmbeddingClient,
  OpenAiCompatibleEmbeddingClient,
} from './adapters/model/embeddingClients';
import {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  assertPostgresDatabase,
} from './adapters/persistence/PgKnowledgeStore';
import { ensurePgVectorSchema } from './adapters/persistence/pgVectorSchema';
import { KnowledgeSyncer } from './application/KnowledgeSyncer';
import type { EmbeddingClient } from './application/ports';
import { readKnowledgeModuleConfig } from './config';

/**
 * Optional Backstage backend module for `ai-chat` that indexes TechDocs, and
 * optionally Catalog entities, into PostgreSQL and registers
 * `knowledge.search`, `knowledge.get_doc_outline`, and
 * `knowledge.read_section` actions.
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
        models: aiChatModelsExtensionPoint,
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
        models,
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

        const {
          syncIntervalSeconds,
          strongSignalRatio,
          topN,
          chunkTokenLimit,
          maxSectionChars,
          sources,
          catalogKinds,
          embedding,
          embeddingSources,
        } = readKnowledgeModuleConfig(config);

        let embeddingClient: EmbeddingClient | undefined;
        if (embedding) {
          await ensurePgVectorSchema(db, embedding.dimensions);
          embeddingClient =
            embedding.kind === 'managed'
              ? new DeferredBackendEmbeddingClient({
                  dimensions: embedding.dimensions,
                  models: models.getModelsHandle(),
                  embeddingId: embedding.embeddingId,
                })
              : new OpenAiCompatibleEmbeddingClient(embedding);
        }

        const store = new PgKnowledgeStore({
          db,
          strongSignalRatio,
          topN,
          embeddingClient,
          embeddingSources,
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
          sources,
          catalogKinds,
        });

        await scheduler.scheduleTask({
          id: 'ai-chat-knowledge-sync',
          frequency: { seconds: syncIntervalSeconds },
          timeout: { seconds: Math.max(60, syncIntervalSeconds) },
          fn: async signal => {
            const summary = await syncer.syncOnce(signal);
            logger.info(
              `Knowledge sync completed: indexed=${summary.indexedDocs} skipped=${summary.skippedDocs} deleted=${summary.deletedDocs}`,
            );
          },
        });
      },
    });
  },
});
