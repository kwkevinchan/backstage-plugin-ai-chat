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
 * Adds the orthogonal `pinned` flag to `ai_chat_user_memories` so retention
 * tier (`kind`) is separated from always-injected Core membership (`pinned`),
 * creates a composite index `(user_ref, pinned, kind)`, and backfills existing
 * `stated` `long_term` memories as `pinned = true` while leaving `inferred`
 * memories unpinned.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('ai_chat_user_memories', table => {
    table.boolean('pinned').notNullable().defaultTo(false);
    table.index(
      ['user_ref', 'pinned', 'kind'],
      'ai_chat_user_memories_user_pinned_kind_idx',
    );
  });

  await knex('ai_chat_user_memories')
    .where({ source: 'stated', kind: 'long_term' })
    .update({ pinned: true });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.alterTable('ai_chat_user_memories', table => {
    table.dropIndex(
      ['user_ref', 'pinned', 'kind'],
      'ai_chat_user_memories_user_pinned_kind_idx',
    );
    table.dropColumn('pinned');
  });
};
