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
 * Records when a run entered `waiting_approval` so `expireStale` can end
 * approval waits that outlive `aiChat.approvalTimeoutSeconds`. Null when the
 * run is not waiting for an approval, and for runs created before this
 * migration (which fall back to `started_at`).
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('runs', table => {
    table
      .string('waiting_since', 32)
      .nullable()
      .comment(
        'ISO 8601 time the run entered waiting_approval; null otherwise',
      );
    table.index(['status', 'waiting_since'], 'runs_status_waiting_since_idx');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.alterTable('runs', table => {
    table.dropIndex(
      ['status', 'waiting_since'],
      'runs_status_waiting_since_idx',
    );
    table.dropColumn('waiting_since');
  });
};
