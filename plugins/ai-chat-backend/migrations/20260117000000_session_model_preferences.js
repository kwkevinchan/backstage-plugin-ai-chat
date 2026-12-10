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
 * Stores per-session model & reasoning effort preferences and records the
 * resolved model id and reasoning effort on each run so approval resumptions
 * and run history preserve the exact model used.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('sessions', table => {
    table
      .string('model_id', 64)
      .nullable()
      .comment('Selected model id override for this session');
    table
      .string('reasoning_effort', 16)
      .nullable()
      .comment(
        'Selected reasoning effort (low, medium, high) for this session',
      );
  });

  await knex.schema.alterTable('runs', table => {
    table
      .string('model_id', 64)
      .nullable()
      .comment('Resolved model id used for this run');
    table
      .string('reasoning_effort', 16)
      .nullable()
      .comment('Reasoning effort requested for this run');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.alterTable('runs', table => {
    table.dropColumn('reasoning_effort');
    table.dropColumn('model_id');
  });

  await knex.schema.alterTable('sessions', table => {
    table.dropColumn('reasoning_effort');
    table.dropColumn('model_id');
  });
};
