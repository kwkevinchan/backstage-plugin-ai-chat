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
 * Tracks dispatched async tasks for the background watchdog so completion
 * notifications are delivered even while no chat run is active.
 *
 * Stores routing identifiers only (`ids_json`, `source_id`, `owner_ref`,
 * timestamps, and terminal status). Never stores workflow summaries, errors,
 * awaited payloads, artifacts, or credentials.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('async_task_watches', table => {
    table.comment('Dispatched async tasks watched for terminal completion');
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('task_id', 255).notNullable();
    table.string('source_id', 64).notNullable();
    table.string('owner_ref', 255).notNullable();
    table
      .text('ids_json')
      .notNullable()
      .comment('JSON object of lookup identifiers (e.g. workflowId, runId)');
    table.string('dispatched_at', 32).notNullable();
    table.string('last_checked_at', 32).nullable();
    table.string('next_check_at', 32).notNullable();
    table.string('terminal_status', 32).nullable();
    table.string('notified_at', 32).nullable();
    table.string('summarized_at', 32).nullable();

    table.primary(['session_id', 'task_id']);
    table.index(['notified_at', 'next_check_at'], 'async_task_watches_due_idx');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('async_task_watches');
};
