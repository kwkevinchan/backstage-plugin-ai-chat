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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type { Knex } from 'knex';
import { TABLE } from './memoryRow';

const HNSW_INDEX = 'ai_chat_user_memories_embedding_hnsw_idx';

/** pgvector cannot build an HNSW index on a `vector` column above this size. */
const PGVECTOR_HNSW_MAX_DIMENSIONS = 2000;

/**
 * The schema that holds the `pgvector` extension, as a quoted identifier, or
 * `undefined` when the extension is not installed. That schema does not have to
 * be on the `search_path` of the connection (for example with
 * `backend.database.pluginDivisionMode: schema`), so every `pgvector` type,
 * function and operator is written with it.
 */
export async function findPgVectorSchema(
  db: Knex,
): Promise<string | undefined> {
  const res = await db.raw(
    `SELECT n.nspname
     FROM pg_extension e
     JOIN pg_namespace n ON n.oid = e.extnamespace
     WHERE e.extname = 'vector'`,
  );
  const name = res.rows?.[0]?.nspname;
  return typeof name === 'string' ? `"${name.replace(/"/g, '""')}"` : undefined;
}

/** Like {@link findPgVectorSchema}, but fails when the extension is missing. */
export async function requirePgVectorSchema(db: Knex): Promise<string> {
  const schema = await findPgVectorSchema(db);
  if (!schema) {
    throw new Error('The PostgreSQL pgvector extension is not installed.');
  }
  return schema;
}

/**
 * Returns `true` when the `pgvector` extension is installed in the current
 * database and the `embedding` column exists on `ai_chat_user_memories`.
 *
 * @public
 */
export async function isMemoryPgVectorReady(db: Knex): Promise<boolean> {
  const extRes = await db.raw(
    "SELECT 1 FROM pg_extension WHERE extname = 'vector'",
  );
  if (!extRes.rows || extRes.rows.length === 0) {
    return false;
  }
  const colRes = await db.raw(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = ?
       AND column_name = 'embedding'`,
    [TABLE],
  );
  return Boolean(colRes.rows && colRes.rows.length > 0);
}

/**
 * Ensures the `pgvector` extension, nullable `embedding vector(N)` column, and
 * HNSW cosine index exist on `ai_chat_user_memories`. Above 2000 dimensions
 * the index is not created, because pgvector cannot index such a column, and
 * the search compares the vectors exactly. Called during module
 * initialization only when `aiChat.memory.embedding` is configured, so
 * full-text-only deployments never require `pgvector`.
 *
 * @public
 */
export async function ensureMemoryPgVectorSchema(
  db: Knex,
  dimensions: number,
  logger?: LoggerService,
): Promise<void> {
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error(
      `Invalid pgvector dimensions: expected a positive integer, got ${dimensions}`,
    );
  }

  let vectorSchema = await findPgVectorSchema(db);
  if (!vectorSchema) {
    try {
      await db.raw('CREATE EXTENSION IF NOT EXISTS vector');
    } catch (err) {
      throw new Error(
        `Failed to enable PostgreSQL pgvector extension (${String(
          err,
        )}). Ask a database administrator to run \`CREATE EXTENSION IF NOT EXISTS vector\`, or omit aiChat.memory.embedding to run in full-text-only mode.`,
      );
    }
    vectorSchema = await requirePgVectorSchema(db);
  }

  const colRes = await db.raw(
    `SELECT format_type(a.atttypid, a.atttypmod) AS col_type
     FROM pg_attribute a
     JOIN pg_class c ON a.attrelid = c.oid
     JOIN pg_namespace n ON c.relnamespace = n.oid
     WHERE c.relname = ?
       AND a.attname = 'embedding'
       AND a.attnum > 0
       AND NOT a.attisdropped
       AND n.nspname = current_schema()`,
    [TABLE],
  );

  if (!colRes.rows || colRes.rows.length === 0) {
    await db.raw(
      `ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS embedding ${vectorSchema}.vector(${dimensions})`,
    );
  } else {
    const colType = String(colRes.rows[0]?.col_type ?? '');
    const dimMatch = colType.match(/(?:^|\.)vector\((\d+)\)$/);
    if (dimMatch && Number(dimMatch[1]) !== dimensions) {
      throw new Error(
        `Existing ${TABLE}.embedding column has type ${colType}, which does not match configured aiChat.memory.embedding.dimensions=${dimensions}. Alter or drop the column to change dimensions.`,
      );
    }
  }

  if (dimensions <= PGVECTOR_HNSW_MAX_DIMENSIONS) {
    await db.raw(
      `CREATE INDEX IF NOT EXISTS ${HNSW_INDEX} ON ${TABLE} USING hnsw (embedding ${vectorSchema}.vector_cosine_ops)`,
    );
  } else {
    logger?.info(
      `Not creating an HNSW index on ${TABLE}.embedding: ${dimensions} dimensions is above the pgvector limit of ${PGVECTOR_HNSW_MAX_DIMENSIONS}. Memory search compares the vectors exactly.`,
    );
  }

  const ready = await isMemoryPgVectorReady(db);
  if (!ready) {
    throw new Error(
      'aiChat.memory.embedding is configured, but the PostgreSQL pgvector extension (or embedding column) is not installed.',
    );
  }
}
