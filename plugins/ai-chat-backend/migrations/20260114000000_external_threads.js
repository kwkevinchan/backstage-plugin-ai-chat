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
 * Stores remote thread pointers for sessions whose agent delegates execution
 * to an external AgentRuntime (such as A2A or a workflow/chat platform).
 * Deleted automatically when the owning session is deleted.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('ai_chat_external_threads', table => {
    table.comment(
      'Remote conversation/task pointers for sessions using an external AgentRuntime',
    );
    table
      .string('session_id', 64)
      .primary()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('runtime_id', 64).notNullable();
    table.string('external_conversation_id', 255).nullable();
    table.string('external_task_id', 255).nullable();
    table.boolean('awaiting_input').notNullable().defaultTo(false);
    table.text('state_json').nullable();
    table.string('updated_at', 32).notNullable();
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('ai_chat_external_threads');
};
