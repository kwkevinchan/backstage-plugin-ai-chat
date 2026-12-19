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
 * Adds sub-session lineage, fork auto-approval boundary tracking, and run kind
 * metadata for delegated child runs and report runs.
 *
 * - `sessions.parent_session_id`: `ON DELETE RESTRICT` so child sessions are
 *   always deleted explicitly bottom-up inside a transaction alongside their
 *   parent (never silently orphaned or cascaded).
 * - `sessions.delegation_id`: links a sub-session to the delegation grant that
 *   created it (`ON DELETE SET NULL`).
 * - `sessions.forked_copied_up_to_seq`: highest sequence number copied from a
 *   source session during fork so plan drafting does not auto-approve from
 *   inherited user messages.
 * - `runs.delegation_id` / `runs.run_kind`: distinguishes interactive `user`
 *   runs from `delegated_child` and `delegated_report` runs.
 */

/**
 * Disable Knex's implicit per-migration transaction so SQLite can toggle
 * `PRAGMA foreign_keys` outside the rebuild transaction if needed in `down()`.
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
  const apply = async () => {
    await knex.transaction(async trx => {
      await trx.schema.alterTable('sessions', table => {
        table
          .string('parent_session_id', 64)
          .nullable()
          .references('id')
          .inTable('sessions')
          .onDelete('RESTRICT');
        table
          .string('delegation_id', 64)
          .nullable()
          .references('id')
          .inTable('delegations')
          .onDelete('SET NULL');
        table.integer('forked_copied_up_to_seq').nullable();
        table.index(['parent_session_id'], 'idx_sessions_parent_session_id');
        table.index(['delegation_id'], 'idx_sessions_delegation_id');
      });

      await trx.schema.alterTable('runs', table => {
        table
          .string('delegation_id', 64)
          .nullable()
          .references('id')
          .inTable('delegations')
          .onDelete('SET NULL');
        table.string('run_kind', 32).notNullable().defaultTo('user');
        table.index(['delegation_id'], 'idx_runs_delegation_id');
        table.index(['run_kind'], 'idx_runs_run_kind');
      });
    });
  };

  if (isSqlite(knex)) {
    const pragmaRows = await knex.raw('PRAGMA foreign_keys');
    const first = Array.isArray(pragmaRows) ? pragmaRows[0] : pragmaRows;
    const fkWasOn = Boolean(first && Number(first.foreign_keys) === 1);
    await knex.raw('PRAGMA foreign_keys = OFF');
    try {
      await apply();
    } finally {
      if (fkWasOn) {
        await knex.raw('PRAGMA foreign_keys = ON');
      }
    }
    return;
  }

  await apply();
};

/**
 * Rebuilds `runs` and `sessions` without the columns and foreign keys added by
 * `up()`. SQLite refuses `ALTER TABLE DROP COLUMN` on columns referenced by a
 * foreign key constraint, so we copy rows into clean replacement tables and
 * recreate all pre-existing indexes.
 *
 * @param {import('knex').Knex.Transaction} trx
 */
async function rebuildSqliteDown(trx) {
  await trx.schema.createTable('sessions__rebuild', table => {
    table.string('id', 64).primary();
    table.string('owner_ref', 255).notNullable();
    table.string('agent_id', 64).notNullable();
    table.string('title', 255).nullable();
    table.string('entity_ref', 255).nullable();
    table.text('enabled_toolsets').notNullable();
    table.integer('next_seq').notNullable().defaultTo(1);
    table.string('forked_from_session', 64).nullable();
    table.integer('forked_from_seq').nullable();
    table.boolean('pinned').notNullable().defaultTo(false);
    table.string('archived_at', 32).nullable();
    table.string('created_at', 32).notNullable();
    table.string('updated_at', 32).notNullable();
    table.string('model_id', 64).nullable();
    table.string('reasoning_effort', 16).nullable();
    table.boolean('auto_approve_tasks').notNullable().defaultTo(false);
    table.boolean('auto_approve_delegation').notNullable().defaultTo(false);
  });
  await trx.raw(
    'INSERT INTO `sessions__rebuild` (`id`, `owner_ref`, `agent_id`, `title`, `entity_ref`, `enabled_toolsets`, `next_seq`, `forked_from_session`, `forked_from_seq`, `pinned`, `archived_at`, `created_at`, `updated_at`, `model_id`, `reasoning_effort`, `auto_approve_tasks`, `auto_approve_delegation`) SELECT `id`, `owner_ref`, `agent_id`, `title`, `entity_ref`, `enabled_toolsets`, `next_seq`, `forked_from_session`, `forked_from_seq`, `pinned`, `archived_at`, `created_at`, `updated_at`, `model_id`, `reasoning_effort`, `auto_approve_tasks`, `auto_approve_delegation` FROM `sessions`',
  );

  await trx.schema.createTable('runs__rebuild', table => {
    table.string('id', 64).primary();
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('parent_run_id', 64).nullable();
    table.string('status', 24).notNullable();
    table.string('active_session_id', 64).nullable();
    table.string('lease_owner', 64).nullable();
    table.string('lease_expires_at', 32).nullable();
    table.integer('steps_used').notNullable().defaultTo(0);
    table.integer('tool_calls_used').notNullable().defaultTo(0);
    table.float('elapsed_seconds').notNullable().defaultTo(0);
    table.boolean('cancel_requested').notNullable().defaultTo(false);
    table.string('end_reason', 32).nullable();
    table.string('started_at', 32).notNullable();
    table.string('ended_at', 32).nullable();
    table.integer('read_up_to_seq').notNullable().defaultTo(0);
    table.integer('input_tokens').nullable();
    table.integer('output_tokens').nullable();
    table.string('waiting_since', 32).nullable();
    table.integer('last_input_tokens').nullable();
    table.string('model_id', 64).nullable();
    table.string('reasoning_effort', 16).nullable();
  });
  await trx.raw(
    'INSERT INTO `runs__rebuild` (`id`, `session_id`, `parent_run_id`, `status`, `active_session_id`, `lease_owner`, `lease_expires_at`, `steps_used`, `tool_calls_used`, `elapsed_seconds`, `cancel_requested`, `end_reason`, `started_at`, `ended_at`, `read_up_to_seq`, `input_tokens`, `output_tokens`, `waiting_since`, `last_input_tokens`, `model_id`, `reasoning_effort`) SELECT `id`, `session_id`, `parent_run_id`, `status`, `active_session_id`, `lease_owner`, `lease_expires_at`, `steps_used`, `tool_calls_used`, `elapsed_seconds`, `cancel_requested`, `end_reason`, `started_at`, `ended_at`, `read_up_to_seq`, `input_tokens`, `output_tokens`, `waiting_since`, `last_input_tokens`, `model_id`, `reasoning_effort` FROM `runs`',
  );

  await trx.schema.dropTable('runs');
  await trx.schema.dropTable('sessions');
  await trx.schema.renameTable('sessions__rebuild', 'sessions');
  await trx.schema.renameTable('runs__rebuild', 'runs');

  await trx.schema.alterTable('sessions', table => {
    table.index(['owner_ref'], 'sessions_owner_ref_index');
    table.index(['entity_ref'], 'sessions_entity_ref_index');
    table.index(
      ['owner_ref', 'updated_at'],
      'sessions_owner_ref_updated_at_index',
    );
  });
  await trx.schema.alterTable('runs', table => {
    table.index(['session_id'], 'runs_session_id_index');
    table.unique(['active_session_id'], 'runs_active_session_id_unique');
    table.index(['lease_expires_at'], 'runs_lease_expires_at_index');
    table.index(['status', 'waiting_since'], 'runs_status_waiting_since_idx');
  });
}

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  if (isSqlite(knex)) {
    const pragmaRows = await knex.raw('PRAGMA foreign_keys');
    const first = Array.isArray(pragmaRows) ? pragmaRows[0] : pragmaRows;
    const fkWasOn = Boolean(first && Number(first.foreign_keys) === 1);
    await knex.raw('PRAGMA foreign_keys = OFF');
    try {
      await knex.transaction(async trx => {
        await rebuildSqliteDown(trx);
      });
    } finally {
      if (fkWasOn) {
        await knex.raw('PRAGMA foreign_keys = ON');
      }
    }
    return;
  }

  await knex.transaction(async trx => {
    await trx.schema.alterTable('runs', table => {
      table.dropIndex(['delegation_id'], 'idx_runs_delegation_id');
      table.dropIndex(['run_kind'], 'idx_runs_run_kind');
      table.dropForeign(['delegation_id']);
      table.dropColumn('delegation_id');
      table.dropColumn('run_kind');
    });
    await trx.schema.alterTable('sessions', table => {
      table.dropIndex(['parent_session_id'], 'idx_sessions_parent_session_id');
      table.dropIndex(['delegation_id'], 'idx_sessions_delegation_id');
      table.dropForeign(['parent_session_id']);
      table.dropForeign(['delegation_id']);
      table.dropColumn('parent_session_id');
      table.dropColumn('delegation_id');
      table.dropColumn('forked_copied_up_to_seq');
    });
  });
};
