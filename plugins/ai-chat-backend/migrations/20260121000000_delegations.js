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
 * Creates the persistence tables for delegated runs:
 * - `delegation_chains`: shared budget, step count, circuit breaker, and
 *   lifecycle state for a delegation chain.
 * - `delegations`: per-level grant metadata, immutable execution plan, and
 *   JWE-encrypted refresh token (never plaintext tokens).
 * - `delegation_pending_actions`: actions queued for owner approval during
 *   delegated runs.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('delegation_chains', table => {
    table.comment(
      'Shared budget, step count, circuit breaker, and lifecycle state for a delegation chain',
    );
    table.string('id', 64).primary();
    table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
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

  await knex.schema.createTable('delegations', table => {
    table.comment(
      'Per-level delegation grant with immutable execution plan and JWE-encrypted refresh token',
    );
    table.string('id', 64).primary();
    table
      .string('chain_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegation_chains');
    table
      .string('parent_delegation_id', 64)
      .nullable()
      .references('id')
      .inTable('delegations');
    table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    table
      .string('child_session_id', 64)
      .nullable()
      .references('id')
      .inTable('sessions');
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

    table.index(['status', 'next_renew_at'], 'idx_delegations_renew_due');
    table.index(['status', 'next_dispatch_at'], 'idx_delegations_dispatch_due');
    table.index(
      ['owner_ref', 'keycloak_sid', 'exchange_client_id', 'status'],
      'idx_delegations_owner_sid_client',
    );
    table.index(['chain_id', 'depth'], 'idx_delegations_chain');
  });

  await knex.schema.createTable('delegation_pending_actions', table => {
    table.comment('Tool calls queued for owner approval during delegated runs');
    table.string('id', 64).primary();
    table
      .string('chain_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegation_chains');
    table
      .string('delegation_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegations');
    table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
    table
      .string('source_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions');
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
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('delegation_pending_actions');
  await knex.schema.dropTable('delegations');
  await knex.schema.dropTable('delegation_chains');
};
