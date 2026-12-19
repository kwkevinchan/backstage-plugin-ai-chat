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
 * Adds execution-plan support for delegated runs:
 * - `sessions.auto_approve_delegation`: per-session owner toggle required for
 *   the five-condition auto-approval check (defaults to false; never inherited
 *   on fork).
 * - `delegation_drafts`: pre-confirmation plan drafts awaiting owner approval.
 *   Kept outside `delegation_chains` so unconfirmed drafts never consume the
 *   per-user concurrent chain quota.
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
        'When true, eligible delegated-run plans may bypass the confirmation card if all auto-approve conditions hold',
      );
  });

  await knex.schema.createTable('delegation_drafts', table => {
    table.comment(
      'Pre-confirmation execution plan drafts awaiting owner confirmation (never consumes concurrent chain quota)',
    );
    table.string('id', 64).primary();
    table
      .string('root_session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table.string('owner_ref', 255).notNullable();
    table.string('status', 32).notNullable();
    table.string('origin', 64).notNullable();
    table.text('plan_json').notNullable();
    table.string('plan_hash', 64).notNullable();
    table.string('expires_at', 40).notNullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.index(
      ['root_session_id', 'status', 'created_at'],
      'idx_delegation_drafts_session_status',
    );
    table.index(['status', 'expires_at'], 'idx_delegation_drafts_expires');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('delegation_drafts');
  const clientName = String(knex.client?.config?.client ?? '');
  if (clientName.includes('sqlite')) {
    await knex.raw('ALTER TABLE ?? DROP COLUMN ??', [
      'sessions',
      'auto_approve_delegation',
    ]);
  } else {
    await knex.schema.alterTable('sessions', table => {
      table.dropColumn('auto_approve_delegation');
    });
  }
};
