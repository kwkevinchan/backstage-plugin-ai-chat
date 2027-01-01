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
 * What `AiChatConversations` keeps about the runs and the messages it makes.
 * `policy` is the run policy as JSON; a run or a queued message that has one,
 * `{}` too, was made through that interface. `origin` only records where a
 * session or a queued message came from. All are null for prior rows.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('sessions', table => {
    table.string('origin').nullable().comment('Where the session came from');
  });
  await knex.schema.alterTable('runs', table => {
    table.text('policy').nullable().comment('Run policy as JSON');
  });
  await knex.schema.alterTable('queued_messages', table => {
    table.text('policy').nullable().comment('Run policy as JSON');
    table.string('origin').nullable().comment('Where the message came from');
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.alterTable('queued_messages', table => {
    table.dropColumn('policy');
    table.dropColumn('origin');
  });
  await knex.schema.alterTable('runs', table => {
    table.dropColumn('policy');
  });
  await knex.schema.alterTable('sessions', table => {
    table.dropColumn('origin');
  });
};
