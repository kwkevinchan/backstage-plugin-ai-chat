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

/**
 * Adds optional `pgvector` extension and `embedding` column when `pgvector` is
 * available on the PostgreSQL server. On PostgreSQL instances without
 * `pgvector`, this migration is a safe no-op so full-text search still works.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  const available = await knex.raw(
    "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'",
  );
  if (!available.rows || available.rows.length === 0) {
    return;
  }

  await knex.raw('CREATE EXTENSION IF NOT EXISTS vector');
  await knex.raw(
    'ALTER TABLE ai_chat_knowledge_chunks ADD COLUMN IF NOT EXISTS embedding vector',
  );
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.raw(
    'ALTER TABLE ai_chat_knowledge_chunks DROP COLUMN IF EXISTS embedding',
  );
};
