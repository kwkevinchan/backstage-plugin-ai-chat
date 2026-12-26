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
 * Schema for per-user MCP OAuth 2.1 authentication:
 * - `mcp_oauth_tokens`: encrypted per-(user_ref, server_id) OAuth tokens bound
 *   to `issuer`, with connection status and cached discovery metadata.
 * - `mcp_oauth_states`: short-lived single-use 256-bit PKCE states for
 *   authorization code callbacks.
 * - `mcp_oauth_clients`: dynamic client registration (DCR) cache bound to
 *   `(server_id, issuer)` with AES-256-GCM encrypted `client_secret`.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('mcp_oauth_tokens', table => {
    table.string('user_ref', 256).notNullable();
    table.string('server_id', 64).notNullable();
    table.text('encrypted_tokens').notNullable();
    table.string('issuer', 512).notNullable();
    table.string('status', 32).notNullable().defaultTo('connected');
    table.boolean('has_refresh_token').notNullable().defaultTo(false);
    table.string('expires_at', 40).nullable();
    table.text('discovery_json').nullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.primary(['user_ref', 'server_id']);
    table.index(['server_id'], 'idx_mcp_oauth_tokens_server_id');
  });

  await knex.schema.createTable('mcp_oauth_states', table => {
    table.string('state', 128).primary();
    table.string('user_ref', 256).notNullable();
    table.string('server_id', 64).notNullable();
    table.string('code_verifier', 256).notNullable();
    table.string('expected_issuer', 512).notNullable();
    table.text('discovery_json').notNullable();
    table.text('redirect_after').nullable();
    table.string('expires_at', 40).notNullable();
    table.string('created_at', 40).notNullable();

    table.index(['expires_at'], 'idx_mcp_oauth_states_expires_at');
  });

  await knex.schema.createTable('mcp_oauth_clients', table => {
    table.string('server_id', 64).notNullable();
    table.string('issuer', 512).notNullable();
    table.string('client_id', 512).notNullable();
    table.text('encrypted_client_secret').nullable();
    table.text('metadata_json').nullable();
    table.string('created_at', 40).notNullable();
    table.string('updated_at', 40).notNullable();

    table.primary(['server_id', 'issuer']);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('mcp_oauth_clients');
  await knex.schema.dropTableIfExists('mcp_oauth_states');
  await knex.schema.dropTableIfExists('mcp_oauth_tokens');
};
