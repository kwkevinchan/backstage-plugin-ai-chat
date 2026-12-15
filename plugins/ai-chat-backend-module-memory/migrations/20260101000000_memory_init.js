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
 * Creates the per-user personal memory table and background extraction queue
 * table. Uses its own migration table (`knex_migrations_memory`) and avoids
 * foreign keys into `ai-chat-backend` tables because backend modules initialize
 * before the host plugin.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('ai_chat_user_memories', table => {
    table.text('id').primary();
    table.text('user_ref').notNullable();
    table.text('content').notNullable();
    table.text('source').notNullable();
    table.text('kind').notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable();
    table.timestamp('last_used_at', { useTz: true }).notNullable();
    table.timestamp('expires_at', { useTz: true }).nullable();
    table.integer('use_count').notNullable().defaultTo(0);
    table.text('source_session_id').nullable();
    table.text('source_run_id').nullable();
    table.text('merged_from_ids').notNullable().defaultTo('[]');
    table.text('search_tokens').notNullable();
    table.specificType('search_tsv', 'tsvector').notNullable();

    table.index(['user_ref', 'kind'], 'ai_chat_user_memories_user_kind_idx');
    table.index(
      ['user_ref', 'expires_at'],
      'ai_chat_user_memories_user_expires_idx',
    );
  });

  await knex.raw(
    'CREATE INDEX ai_chat_user_memories_search_tsv_idx ON ai_chat_user_memories USING GIN (search_tsv)',
  );

  await knex.schema.createTable('ai_chat_memory_extraction_queue', table => {
    table.text('run_id').primary();
    table.text('session_id').notNullable();
    table.text('user_ref').notNullable();
    table.timestamp('enqueued_at', { useTz: true }).notNullable();
    table.integer('attempts').notNullable().defaultTo(0);
    table.text('last_error').nullable();
    table.timestamp('processed_at', { useTz: true }).nullable();

    table.index(
      ['processed_at', 'enqueued_at'],
      'ai_chat_memory_extraction_queue_pending_idx',
    );
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('ai_chat_memory_extraction_queue');
  await knex.schema.dropTableIfExists('ai_chat_user_memories');
};
