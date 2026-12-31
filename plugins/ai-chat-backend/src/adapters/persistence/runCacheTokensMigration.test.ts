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
import { createDb } from '../../__testUtils__';
import { rollbackPast } from './__testUtils__/migrationTestUtils';

describe('the migration of the cache token columns on runs', () => {
  const config = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };

  it('adds the two nullable columns, empty for prior rows, and drops them on rollback', async () => {
    const knex = await createDb();
    try {
      for (;;) {
        const pending = (await knex.migrate.list(config))[1] as {
          file: string;
        }[];
        if (pending[0].file === '20260124000000_run_cache_tokens.js') {
          break;
        }
        await knex.migrate.up(config);
      }
      await knex('sessions').insert({
        id: 's1',
        owner_ref: 'user:default/jane',
        agent_id: 'default',
        enabled_toolsets: '[]',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      });
      await knex('runs').insert({
        id: 'r1',
        session_id: 's1',
        status: 'completed',
        steps_used: 2,
        input_tokens: 300,
        started_at: '2026-01-01T00:00:00.000Z',
      });

      await knex.migrate.up(config);
      expect(
        await knex('runs').first(
          'input_tokens',
          'cached_input_tokens',
          'cache_write_tokens',
        ),
      ).toEqual({
        input_tokens: 300,
        cached_input_tokens: null,
        cache_write_tokens: null,
      });

      await rollbackPast(knex, config, '20260124000000_run_cache_tokens.js');
      expect(await knex.schema.hasColumn('runs', 'cached_input_tokens')).toBe(
        false,
      );
      expect(await knex.schema.hasColumn('runs', 'cache_write_tokens')).toBe(
        false,
      );
      expect(await knex('runs').first('id', 'input_tokens')).toEqual({
        id: 'r1',
        input_tokens: 300,
      });
    } finally {
      await knex.destroy();
    }
  });
});
