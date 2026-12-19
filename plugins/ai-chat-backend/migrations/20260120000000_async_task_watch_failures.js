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
 * Tracks consecutive status-check failures per watched async task so failing
 * watches back off exponentially up to `maxBackoffSeconds` and reset to zero
 * on the next successful check.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('async_task_watches', table => {
    table
      .integer('consecutive_failures')
      .notNullable()
      .defaultTo(0)
      .comment(
        'Number of consecutive status-check failures used for exponential backoff',
      );
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.alterTable('async_task_watches', table => {
    table.dropColumn('consecutive_failures');
  });
};
