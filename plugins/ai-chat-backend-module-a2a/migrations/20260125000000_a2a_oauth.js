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

/**
 * Adds encrypted per-user A2A OAuth 2.1 token and single-use PKCE state tables.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('a2a_oauth_tokens', table => {
    table.string('user_ref', 255).notNullable();
    table.string('target_id', 128).notNullable();
    table.text('encrypted_tokens').notNullable();
    table.string('issuer', 512).notNullable();
    table.timestamp('expires_at', { useTz: true }).nullable();
    table.boolean('reauth_required').notNullable().defaultTo(false);
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table
      .timestamp('updated_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table.primary(['user_ref', 'target_id']);
    table.index(['target_id'], 'a2a_oauth_tokens_target_idx');
  });

  await knex.schema.createTable('a2a_oauth_states', table => {
    table.string('state', 128).primary();
    table.string('user_ref', 255).notNullable();
    table.string('target_id', 128).notNullable();
    table.string('code_verifier', 255).notNullable();
    table.string('issuer', 512).notNullable();
    table.string('authorization_url', 2048).notNullable();
    table.string('token_url', 2048).notNullable();
    table.string('revocation_url', 2048).nullable();
    table.boolean('iss_supported').notNullable().defaultTo(false);
    table.string('redirect_after', 1024).notNullable();
    table.string('session_id', 255).nullable();
    table.string('external_task_id', 255).nullable();
    table.timestamp('expires_at', { useTz: true }).notNullable();
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now());
    table.index(['expires_at'], 'a2a_oauth_states_expires_idx');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('a2a_oauth_states');
  await knex.schema.dropTableIfExists('a2a_oauth_tokens');
};
