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
 * The bytes of an image may be in an object store (D-27). `object_key` is the
 * key of its object, and `bytes` is then empty; an image stored before keeps
 * its bytes in the row. `attachment_object_deletions` lists the objects whose
 * rows are deleted: the transaction that deletes a row adds its key, and the
 * key leaves the list once the object is deleted.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('attachments', table => {
    table.binary('bytes').nullable().alter();
    table
      .string('object_key', 1024)
      .nullable()
      .comment('The key of the object that holds the bytes');
  });
  await knex.schema.createTable('attachment_object_deletions', table => {
    table.comment('Objects of deleted images that are still to be deleted');
    table.string('object_key', 1024).primary();
    table.string('created_at', 32).notNullable();
  });
};

/**
 * Refuses while an image has its bytes in an object store: the column of the
 * bytes cannot be required again without them. Also refuses while
 * `attachment_object_deletions` has a row: each one is an object that is
 * still to be deleted, and dropping the table would leave it in the store
 * with nothing that points to it.
 *
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  const inStore = await knex('attachments')
    .whereNotNull('object_key')
    .first('id');
  if (inStore) {
    throw new Error(
      'Some images have their bytes in an object store; the migration cannot be undone',
    );
  }
  const pending = await knex('attachment_object_deletions').first('object_key');
  if (pending) {
    throw new Error(
      'Some deleted images still have an object to delete; the migration cannot be undone until attachment_object_deletions is empty',
    );
  }
  await knex.schema.dropTable('attachment_object_deletions');
  await knex.schema.alterTable('attachments', table => {
    table.dropColumn('object_key');
  });
  await knex.schema.alterTable('attachments', table => {
    table.binary('bytes').notNullable().alter();
  });
};
