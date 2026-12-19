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
 * Binds a proactive-report delegation chain to the asynchronous task it
 * reports on:
 *
 * - `delegation_chains.async_task_id`: task id the chain waits for.
 * - `delegation_chains.async_task_binding_json`: the status action and the
 *   exact input a report run may use to read that one task.
 */

/**
 * Disable Knex's implicit per-migration transaction so SQLite can toggle
 * `PRAGMA foreign_keys` around the table rebuild that `dropColumn` performs.
 */
exports.config = { transaction: false };

/**
 * @param {import('knex').Knex} knex
 * @returns {boolean}
 */
function isSqlite(knex) {
  return String(knex.client?.config?.client ?? '').includes('sqlite');
}

/**
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('delegation_chains', table => {
    table.string('async_task_id', 255).nullable();
    table.text('async_task_binding_json').nullable();
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  const drop = async () => {
    await knex.schema.alterTable('delegation_chains', table => {
      table.dropColumn('async_task_id');
      table.dropColumn('async_task_binding_json');
    });
  };
  if (isSqlite(knex)) {
    const pragmaRows = await knex.raw('PRAGMA foreign_keys');
    const first = Array.isArray(pragmaRows) ? pragmaRows[0] : pragmaRows;
    const fkWasOn = Boolean(first && Number(first.foreign_keys) === 1);
    await knex.raw('PRAGMA foreign_keys = OFF');
    try {
      await drop();
    } finally {
      if (fkWasOn) {
        await knex.raw('PRAGMA foreign_keys = ON');
      }
    }
    return;
  }
  await drop();
};
