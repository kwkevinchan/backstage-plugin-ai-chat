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
 * The sessions that the retention removed and kept in an object store
 * (SE-07). The content is in the object; a row says whose it is and where
 * it is, so that the owner can list them. It has no foreign key: the session
 * row is gone. The transaction that deletes the session writes the row.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('expired_sessions', table => {
    table.comment('Sessions removed by the retention, kept in an object store');
    table.string('session_id', 64).primary();
    table.string('owner_ref', 255).notNullable();
    table.string('agent_id', 64).notNullable();
    table.string('title', 255).nullable();
    table.string('entity_ref', 255).nullable();
    table.string('created_at', 32).notNullable();
    table.string('updated_at', 32).notNullable();
    table.string('expired_at', 32).notNullable();
    table
      .string('object_key', 1024)
      .notNullable()
      .comment('The key of the object that holds the session');
    table.index(['owner_ref', 'expired_at'], 'expired_sessions_owner_idx');
  });
};

/**
 * Refuses while `expired_sessions` has a row: each one points to the object of
 * a session that the retention removed, and it is the only list of them.
 * Dropping the table would leave the objects in the store, with nothing that
 * says whose they are.
 *
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  const kept = await knex('expired_sessions').first('session_id');
  if (kept) {
    throw new Error(
      'Some expired sessions are listed in expired_sessions; the migration cannot be undone until the table is empty',
    );
  }
  await knex.schema.dropTable('expired_sessions');
};
