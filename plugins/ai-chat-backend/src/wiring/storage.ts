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
  resolvePackagePath,
  type DatabaseService,
  type LoggerService,
} from '@backstage/backend-plugin-api';
import type { Clock, IdGenerator } from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import {
  S3AttachmentObjects,
  S3ExpiredSessionStore,
} from '../adapters/objectStorage';
import {
  assertSingleSqliteConnection,
  KnexAttachmentStore,
  KnexExpiredSessionRepository,
  KnexItemLog,
  KnexSessionRepository,
  KnexShareRepository,
} from '../adapters/persistence';
import type { RunTelemetry } from '../application';
import type { TaskDispatchCheck } from '../application/asyncTasks/taskDispatch';
import type { AiChatConfig } from '../config';

/** The database of the plugin, after its migrations. */
export async function openDatabase(database: DatabaseService): Promise<Knex> {
  const db = await database.getClient();
  assertSingleSqliteConnection(db);
  if (!database.migrations?.skip) {
    await db.migrate.latest({
      directory: resolvePackagePath(
        '@kwkevinchan/backstage-plugin-ai-chat-backend',
        'migrations',
      ),
    });
  }
  return db;
}

/** The stores of the conversations: items, images, sessions and shares. */
export function wireStores(deps: {
  db: Knex;
  aiChat: AiChatConfig;
  clock: Clock;
  ids: IdGenerator;
  telemetry: RunTelemetry;
  logger: LoggerService;
  isTaskDispatch: TaskDispatchCheck;
}) {
  const { db, aiChat, clock, ids, telemetry, logger, isTaskDispatch } = deps;
  const items = new KnexItemLog(db, clock, {
    isTaskDispatch,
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
            s3Recorder(telemetry),
          ),
          logger,
        }
      : undefined,
  );
  const sessions = new KnexSessionRepository(
    db,
    clock,
    ids,
    logger,
    attachments,
  );
  const shares = new KnexShareRepository(db, clock, ids);
  return { items, attachments, sessions, shares };
}

/** Where the expired sessions go; `undefined` when they are not kept. */
export function wireExpiredSessions(
  db: Knex,
  aiChat: AiChatConfig,
  telemetry: RunTelemetry,
) {
  if (aiChat.expiredSessions.store !== 's3') return undefined;
  return {
    sessions: new KnexExpiredSessionRepository(db),
    store: S3ExpiredSessionStore.create(
      aiChat.expiredSessions.s3,
      s3Recorder(telemetry),
    ),
  };
}

function s3Recorder(telemetry: RunTelemetry) {
  return (op: 'put' | 'get' | 'delete' | 'copy', result: 'ok' | 'failed') =>
    telemetry.storageOperation('s3', op, result);
}
