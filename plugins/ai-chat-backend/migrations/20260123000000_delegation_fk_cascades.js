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
 * Adds `ON DELETE CASCADE` (and `ON DELETE SET NULL` for nullable child session
 * references) to the delegation tables created in `20260121000000_delegations.js`
 * so deleting a session or purging expired sessions cascades cleanly without
 * violating foreign-key constraints on PostgreSQL or SQLite.
 */

/**
 * Disable Knex's implicit per-migration transaction so SQLite can toggle
 * `PRAGMA foreign_keys` outside the rebuild transaction. Both dialects still
 * execute all schema changes inside an explicit transaction.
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
 * @param {import('knex').Knex.Transaction} trx
 * @param {boolean} withCascades
 */
async function rebuildSqliteTables(trx, withCascades) {
  const cascade = withCascades ? 'CASCADE' : undefined;
  const setNull = withCascades ? 'SET NULL' : undefined;

  // 1. Rebuild delegation_chains
  await trx.schema.createTable('delegation_chains__rebuild', table => {
    table.comment(
      'Shared budget, step count, circuit breaker, and lifecycle state for a delegation chain',
    );
    table.string('id', 64).primary();
    const rootFk = table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    if (cascade) rootFk.onDelete(cascade);
    table.string('owner_ref', 255).notNullable();
    table.string('status', 32).notNullable();
    table.string('use_case', 32).notNullable();
    table.string('approval_mode', 32).notNullable();
    table.integer('max_total_tokens').notNullable();
    table.integer('max_tool_calls').notNullable();
    table.integer('max_steps').notNullable();
    table.integer('max_wall_clock_seconds').notNullable();
    table.integer('used_total_tokens').notNullable().defaultTo(0);
    table.integer('used_tool_calls').notNullable().defaultTo(0);
    table.integer('used_steps').notNullable().defaultTo(0);
    table.integer('blocked_calls_count').notNullable().defaultTo(0);
    table.integer('circuit_breaker_limit').notNullable();
    table.string('tripped_at', 40).nullable();
    table.text('unexecuted_steps_json').nullable();
    table.string('expires_at', 40).notNullable();
    table.string('started_at', 40).nullable();
    table.string('ended_at', 40).nullable();
    table.string('end_reason', 64).nullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();
  });

  await trx.raw('INSERT INTO ?? SELECT * FROM ??', [
    'delegation_chains__rebuild',
    'delegation_chains',
  ]);

  // 2. Rebuild delegations
  await trx.schema.createTable('delegations__rebuild', table => {
    table.comment(
      'Per-level delegation grant with immutable execution plan and JWE-encrypted refresh token',
    );
    table.string('id', 64).primary();
    const chainFk = table
      .string('chain_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegation_chains');
    if (cascade) chainFk.onDelete(cascade);
    const parentFk = table
      .string('parent_delegation_id', 64)
      .nullable()
      .references('id')
      .inTable('delegations');
    if (cascade) parentFk.onDelete(cascade);
    const rootFk = table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    if (cascade) rootFk.onDelete(cascade);
    const childFk = table
      .string('child_session_id', 64)
      .nullable()
      .references('id')
      .inTable('sessions');
    if (setNull) childFk.onDelete(setNull);
    table.string('owner_ref', 255).notNullable();
    table.integer('depth').notNullable();
    table.string('status', 32).notNullable();
    table.text('plan_json').notNullable();
    table.string('plan_hash', 64).notNullable();
    table.string('exchange_client_id', 128).notNullable();
    table.string('keycloak_sid', 128).nullable();
    table
      .text('encrypted_refresh_token')
      .nullable()
      .comment(
        'Compact direct JWE encrypted with the delegation key; NULL once ended',
      );
    table.string('last_renewed_at', 40).nullable();
    table.string('next_renew_at', 40).nullable();
    table.boolean('report_pending').notNullable().defaultTo(false);
    table.string('next_dispatch_at', 40).nullable();
    table.integer('dispatch_attempts').notNullable().defaultTo(0);
    table.string('expires_at', 40).notNullable();
    table.string('ended_at', 40).nullable();
    table.string('end_reason', 64).nullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();
  });

  await trx.raw('INSERT INTO ?? SELECT * FROM ??', [
    'delegations__rebuild',
    'delegations',
  ]);

  // 3. Rebuild delegation_pending_actions
  await trx.schema.createTable('delegation_pending_actions__rebuild', table => {
    table.comment('Tool calls queued for owner approval during delegated runs');
    table.string('id', 64).primary();
    const chainFk = table
      .string('chain_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegation_chains');
    if (cascade) chainFk.onDelete(cascade);
    const delFk = table
      .string('delegation_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegations');
    if (cascade) delFk.onDelete(cascade);
    const rootFk = table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    if (cascade) rootFk.onDelete(cascade);
    const srcFk = table
      .string('source_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    if (cascade) srcFk.onDelete(cascade);
    table.string('source_run_id', 64).notNullable();
    table.string('call_id', 128).notNullable();
    table.string('owner_ref', 255).notNullable();
    table.string('tool_id', 255).notNullable();
    table.text('input_json').notNullable();
    table.string('schema_hash', 64).notNullable();
    table.string('reason', 64).notNullable();
    table.string('status', 32).notNullable();
    table.string('decided_by', 255).nullable();
    table.string('decided_at', 40).nullable();
    table.string('result_status', 32).nullable();
    table.text('result_summary_json').nullable();
    table.string('expires_at', 40).notNullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();
  });

  await trx.raw('INSERT INTO ?? SELECT * FROM ??', [
    'delegation_pending_actions__rebuild',
    'delegation_pending_actions',
  ]);

  // Drop old tables in child-to-parent order, then rename rebuilt tables.
  await trx.schema.dropTable('delegation_pending_actions');
  await trx.schema.dropTable('delegations');
  await trx.schema.dropTable('delegation_chains');

  await trx.schema.renameTable(
    'delegation_chains__rebuild',
    'delegation_chains',
  );
  await trx.schema.renameTable('delegations__rebuild', 'delegations');
  await trx.schema.renameTable(
    'delegation_pending_actions__rebuild',
    'delegation_pending_actions',
  );

  // Recreate indexes and unique constraints.
  await trx.schema.alterTable('delegation_chains', table => {
    table.index(
      ['owner_ref', 'status', 'created_at'],
      'idx_delegation_chains_owner_status',
    );
    table.index(
      ['owner_ref', 'tripped_at'],
      'idx_delegation_chains_owner_tripped',
    );
    table.index(
      ['root_session_id', 'status'],
      'idx_delegation_chains_root_session',
    );
  });

  await trx.schema.alterTable('delegations', table => {
    table.index(['status', 'next_renew_at'], 'idx_delegations_renew_due');
    table.index(['status', 'next_dispatch_at'], 'idx_delegations_dispatch_due');
    table.index(
      ['owner_ref', 'keycloak_sid', 'exchange_client_id', 'status'],
      'idx_delegations_owner_sid_client',
    );
    table.index(['chain_id', 'depth'], 'idx_delegations_chain');
  });

  await trx.schema.alterTable('delegation_pending_actions', table => {
    table.unique(
      ['delegation_id', 'call_id'],
      'delegation_pending_actions_call_uniq',
    );
    table.index(
      ['root_session_id', 'status', 'created_at'],
      'idx_delegation_pending_root_status',
    );
    table.index(['status', 'expires_at'], 'idx_delegation_pending_expires');
  });
}

/**
 * @param {import('knex').Knex} knex
 * @param {boolean} withCascades
 */
async function updateForeignKeys(knex, withCascades) {
  if (isSqlite(knex)) {
    const pragmaRows = await knex.raw('PRAGMA foreign_keys');
    const first = Array.isArray(pragmaRows) ? pragmaRows[0] : pragmaRows;
    const fkWasOn = Boolean(first && Number(first.foreign_keys) === 1);
    await knex.raw('PRAGMA foreign_keys = OFF');
    try {
      await knex.transaction(trx => rebuildSqliteTables(trx, withCascades));
    } finally {
      if (fkWasOn) {
        await knex.raw('PRAGMA foreign_keys = ON');
      }
    }
    return;
  }

  await knex.transaction(async trx => {
    await trx.schema.alterTable('delegation_chains', table => {
      table.dropForeign(['root_session_id']);
      const fk = table
        .foreign('root_session_id')
        .references('id')
        .inTable('sessions');
      if (withCascades) fk.onDelete('CASCADE');
    });

    await trx.schema.alterTable('delegations', table => {
      table.dropForeign(['chain_id']);
      table.dropForeign(['parent_delegation_id']);
      table.dropForeign(['root_session_id']);
      table.dropForeign(['child_session_id']);

      const chainFk = table
        .foreign('chain_id')
        .references('id')
        .inTable('delegation_chains');
      const parentFk = table
        .foreign('parent_delegation_id')
        .references('id')
        .inTable('delegations');
      const rootFk = table
        .foreign('root_session_id')
        .references('id')
        .inTable('sessions');
      const childFk = table
        .foreign('child_session_id')
        .references('id')
        .inTable('sessions');

      if (withCascades) {
        chainFk.onDelete('CASCADE');
        parentFk.onDelete('CASCADE');
        rootFk.onDelete('CASCADE');
        childFk.onDelete('SET NULL');
      }
    });

    await trx.schema.alterTable('delegation_pending_actions', table => {
      table.dropForeign(['chain_id']);
      table.dropForeign(['delegation_id']);
      table.dropForeign(['root_session_id']);
      table.dropForeign(['source_session_id']);

      const chainFk = table
        .foreign('chain_id')
        .references('id')
        .inTable('delegation_chains');
      const delFk = table
        .foreign('delegation_id')
        .references('id')
        .inTable('delegations');
      const rootFk = table
        .foreign('root_session_id')
        .references('id')
        .inTable('sessions');
      const srcFk = table
        .foreign('source_session_id')
        .references('id')
        .inTable('sessions');

      if (withCascades) {
        chainFk.onDelete('CASCADE');
        delFk.onDelete('CASCADE');
        rootFk.onDelete('CASCADE');
        srcFk.onDelete('CASCADE');
      }
    });
  });
}

/**
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await updateForeignKeys(knex, true);
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await updateForeignKeys(knex, false);
};
