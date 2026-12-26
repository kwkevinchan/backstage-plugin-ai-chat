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

import { resolvePackagePath } from '@backstage/backend-plugin-api';
import type { Knex } from 'knex';
import { createDb } from '../../__testUtils__';
import { rollbackPast } from './__testUtils__/migrationTestUtils';

const config = {
  directory: resolvePackagePath(
    '@kwkevinchan/backstage-plugin-ai-chat-backend',
    'migrations',
  ),
};

describe('the migration of approval_timeout', () => {
  let knex: Knex;

  beforeEach(async () => {
    knex = await createDb();
  });

  afterEach(async () => {
    await knex.destroy();
  });

  it('adds nullable waiting_since on runs and removes it on rollback', async () => {
    await knex.migrate.latest(config);
    const info = await knex('runs').columnInfo();
    expect(info.waiting_since).toBeDefined();
    expect(info.waiting_since.nullable).toBe(true);

    await rollbackPast(knex, config, '20260115000000_approval_timeout.js');
    const afterRollback = await knex('runs').columnInfo();
    expect(afterRollback.waiting_since).toBeUndefined();
  });
});
