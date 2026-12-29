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
 * `ai_chat_async_tasks`: one row for each long task of a session, so the tasks
 * of a user can be listed across sessions without reading their logs. The row
 * is the latest snapshot; the session log stays the record of the task. Tasks
 * that were dispatched before this migration get a row when their status is
 * next read or changes.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('ai_chat_async_tasks', table => {
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('source_id', 64).notNullable();
    table.string('task_id', 256).notNullable();
    table.string('owner_ref', 256).notNullable();
    table.string('status', 32).notNullable();
    table.string('title', 256).notNullable();
    table.text('summary').nullable();
    table.text('url').nullable();
    table.text('snapshot_json').notNullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.primary(['session_id', 'source_id', 'task_id']);
    table.index(['owner_ref', 'updated_at'], 'idx_async_tasks_owner_updated');
    table.index(['owner_ref', 'status'], 'idx_async_tasks_owner_status');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('ai_chat_async_tasks');
};
