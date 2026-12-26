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

import type { Knex } from 'knex';

export const TABLE = 'ai_chat_knowledge_chunks';

/**
 * Returns `true` when the `pgvector` extension is installed in the current
 * database and the `embedding` column exists on `ai_chat_knowledge_chunks`.
 *
 * @public
 */
export async function isPgVectorReady(db: Knex): Promise<boolean> {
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
 * Fails fast when `aiChat.knowledge.embedding` is configured on a PostgreSQL
 * instance that does not have the `pgvector` extension and `embedding` column.
 *
 * @public
 */
export async function assertPgVectorReady(db: Knex): Promise<void> {
  const ready = await isPgVectorReady(db);
  if (!ready) {
    throw new Error(
      'aiChat.knowledge.embedding is configured, but the PostgreSQL pgvector extension (or embedding column) is not installed. Ask a database administrator to run `CREATE EXTENSION IF NOT EXISTS vector`, or omit aiChat.knowledge.embedding to run in full-text-only mode.',
    );
  }
}

/**
 * Ensures the `pgvector` extension and typed `embedding vector(N)` column exist
 * on `ai_chat_knowledge_chunks`. Called during module initialization only when
 * `aiChat.knowledge.embedding` is configured, so full-text-only deployments
 * never require `pgvector` or extension-creation privileges.
 *
 * Throws a clear error if `pgvector` cannot be enabled or if an existing
 * `embedding` column has a different vector dimension than `dimensions`.
 *
 * @public
 */
export async function ensurePgVectorSchema(
  db: Knex,
  dimensions: number,
): Promise<void> {
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error(
      `Invalid pgvector dimensions: expected a positive integer, got ${dimensions}`,
    );
  }

  const extRes = await db.raw(
    "SELECT 1 FROM pg_extension WHERE extname = 'vector'",
  );
  if (!extRes.rows || extRes.rows.length === 0) {
    try {
      await db.raw('CREATE EXTENSION IF NOT EXISTS vector');
    } catch (err) {
      throw new Error(
        `Failed to enable PostgreSQL pgvector extension (${String(
          err,
        )}). Ask a database administrator to run \`CREATE EXTENSION IF NOT EXISTS vector\`, or omit aiChat.knowledge.embedding to run in full-text-only mode.`,
      );
    }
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
      `ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS embedding vector(${dimensions})`,
    );
  } else {
    const colType = String(colRes.rows[0]?.col_type ?? '');
    const dimMatch = colType.match(/^vector\((\d+)\)$/);
    if (dimMatch && Number(dimMatch[1]) !== dimensions) {
      throw new Error(
        `Existing ${TABLE}.embedding column has type ${colType}, which does not match configured aiChat.knowledge.embedding.dimensions=${dimensions}. Alter or drop the column and re-index to change dimensions.`,
      );
    }
  }

  await assertPgVectorReady(db);
}
