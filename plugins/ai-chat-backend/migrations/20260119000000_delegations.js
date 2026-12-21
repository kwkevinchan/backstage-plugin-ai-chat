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
 * Converged schema for external Temporal-backed delegations:
 * - `sessions.auto_approve_delegation`: owner opt-in toggle for auto-approval.
 * - `delegation_drafts`: pre-confirmation drafted execution plans.
 * - `delegation_oauth_states`: short-lived single-use PKCE states for offline
 *   authorization redirects (never stores tokens).
 * - `delegation_records`: lightweight index mapping a session to its external
 *   delegation workflow and idempotent report delivery state.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('sessions', table => {
    table
      .boolean('auto_approve_delegation')
      .notNullable()
      .defaultTo(false)
      .comment(
        'When true, eligible delegation execution plans may start without manual confirmation',
      );
    table
      .integer('forked_copied_up_to_seq')
      .nullable()
      .comment(
        'Highest item seq copied from a forked source session, excluded when drafting isolated delegation plans',
      );
  });

  await knex.schema.createTable('delegation_drafts', table => {
    table.string('id', 64).primary();
    table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('owner_ref', 256).notNullable();
    table.string('origin', 64).notNullable();
    table.text('plan_json').notNullable();
    table.string('plan_hash', 128).notNullable();
    table.string('status', 32).notNullable();
    table.string('expires_at', 40).notNullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.index(
      ['root_session_id', 'owner_ref', 'status'],
      'idx_delegation_drafts_session_owner_status',
    );
  });

  await knex.schema.createTable('delegation_oauth_states', table => {
    table.string('state', 128).primary();
    table
      .string('draft_id', 64)
      .notNullable()
      .references('id')
      .inTable('delegation_drafts')
      .onDelete('CASCADE');
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('owner_ref', 256).notNullable();
    table.string('code_verifier', 256).notNullable();
    table.text('scopes').notNullable();
    table.text('redirect_after').nullable();
    table.string('expires_at', 40).notNullable();
    table.string('created_at', 40).notNullable();

    table.index(['expires_at'], 'idx_delegation_oauth_states_expires_at');
  });

  await knex.schema.createTable('delegation_records', table => {
    table.string('id', 64).primary();
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('owner_ref', 256).notNullable();
    table.string('workflow_id', 256).notNullable().unique();
    table.string('run_id', 128).nullable();
    table.string('task_queue', 128).nullable();
    table.string('namespace', 128).nullable();
    table.text('goal').notNullable();
    table.string('approval_mode', 32).notNullable();
    table.text('plan_json').notNullable();
    table.string('status', 32).notNullable();
    table.string('workspace_id', 128).nullable();
    table.text('summary').nullable();
    table.text('end_reason').nullable();
    table.integer('used_tokens').notNullable().defaultTo(0);
    table.integer('max_total_tokens').notNullable().defaultTo(0);
    table.integer('tool_calls').notNullable().defaultTo(0);
    table.integer('max_tool_calls').notNullable().defaultTo(0);
    table.integer('execution_ms').notNullable().defaultTo(0);
    table.boolean('circuit_breaker_tripped').notNullable().defaultTo(false);
    table.string('circuit_breaker_tripped_at', 40).nullable();
    table.string('report_delivered_at', 40).nullable();
    table.integer('report_item_seq').nullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.index(
      ['session_id', 'owner_ref', 'created_at'],
      'idx_delegation_records_session_owner',
    );
    table.index(
      ['owner_ref', 'circuit_breaker_tripped_at'],
      'idx_delegation_records_owner_cb',
    );
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('delegation_records');
  await knex.schema.dropTableIfExists('delegation_oauth_states');
  await knex.schema.dropTableIfExists('delegation_drafts');
  await knex.schema.alterTable('sessions', table => {
    table.dropColumn('forked_copied_up_to_seq');
    table.dropColumn('auto_approve_delegation');
  });
};
