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

// @ts-check

/**
 * Creates the `ai_chat_knowledge_chunks` table for full-text (and future
 * pgvector) knowledge retrieval.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('ai_chat_knowledge_chunks', table => {
    table.string('id', 512).primary();
    table.text('doc_ref').notNullable().index();
    table.text('entity_ref').notNullable().index();
    table.string('source_type', 32).notNullable().index();
    table.text('title').notNullable();
    table.text('section_id').notNullable();
    table.integer('section_order').notNullable().defaultTo(0);
    table.integer('section_level').notNullable().defaultTo(1);
    table.text('heading_path').notNullable();
    table.text('content').notNullable();
    table.text('parent_content').notNullable();
    table.text('search_tokens').notNullable();
    table.specificType('search_tsv', 'tsvector').nullable();
    table.string('content_hash', 128).notNullable();
    table.string('updated_at', 32).notNullable();

    table.index(['doc_ref', 'section_id']);
  });

  await knex.raw(
    'CREATE INDEX ai_chat_knowledge_chunks_tsv_idx ON ai_chat_knowledge_chunks USING GIN (search_tsv)',
  );
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('ai_chat_knowledge_chunks');
};
