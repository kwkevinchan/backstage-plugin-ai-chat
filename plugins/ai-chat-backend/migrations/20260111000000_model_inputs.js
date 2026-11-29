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
 * The record of the input of each model call of a step (D-34): only what the
 * log cannot give again. The system prompt, the instructions of the loop and
 * the tools are in `model_input_parts`, one row per content and session, by
 * a hash of the content. Both tables go with the session (foreign keys with
 * cascade), and `model_inputs` with its run.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('model_input_parts', table => {
    table.comment('Parts of the model inputs of a session, stored once each');
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE');
    table
      .string('hash', 64)
      .notNullable()
      .comment('sha256 of the kind, a line break and the content, in hex');
    table
      .string('kind', 16)
      .notNullable()
      .comment('system, instructions or tools');
    table
      .text('content')
      .notNullable()
      .comment('The system prompt; the instructions and the tools as JSON');
    table.string('created_at', 32).notNullable();
    table.primary(['session_id', 'hash']);
  });

  await knex.schema.createTable('model_inputs', table => {
    table.comment(
      'What the log cannot give again of the model input of a step',
    );
    table
      .string('session_id', 64)
      .notNullable()
      .references('id')
      .inTable('sessions')
      .onDelete('CASCADE')
      .index();
    table
      .string('run_id', 64)
      .notNullable()
      .references('id')
      .inTable('runs')
      .onDelete('CASCADE');
    table.integer('step').notNullable();
    table.string('system_hash', 64).notNullable();
    table.string('instructions_hash', 64).notNullable();
    table.string('tools_hash', 64).notNullable();
    table
      .text('provided')
      .nullable()
      .comment('The text of the context providers, as the model got it');
    table
      .text('layout')
      .notNullable()
      .comment('JSON: the items and what the budget left out or shortened');
    table.string('created_at', 32).notNullable();
    table.primary(['run_id', 'step']);
    for (const column of ['system_hash', 'instructions_hash', 'tools_hash']) {
      table
        .foreign(['session_id', column])
        .references(['session_id', 'hash'])
        .inTable('model_input_parts')
        .onDelete('CASCADE');
    }
  });
};

/**
 * @param {import('knex').Knex} knex
 */
exports.down = async function down(knex) {
  await knex.schema.dropTable('model_inputs');
  await knex.schema.dropTable('model_input_parts');
};
