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

describe('the migration of the tokens of runs', () => {
  const config = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };

  it('adds the columns, empty for a run of before, and undoing it drops only those columns', async () => {
    const knex = await createDb();
    try {
      // The migrations before this one; later ones may follow it.
      for (;;) {
        const pending = (await knex.migrate.list(config))[1] as {
          file: string;
        }[];
        if (pending[0].file === '20260110000000_run_tokens.js') break;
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
        started_at: '2026-01-01T00:00:00.000Z',
      });
      await knex.migrate.up(config);
      expect(
        await knex('runs').first('steps_used', 'input_tokens', 'output_tokens'),
      ).toEqual({ steps_used: 2, input_tokens: null, output_tokens: null });

      await knex.migrate.down(config);
      expect(await knex.schema.hasColumn('runs', 'input_tokens')).toBe(false);
      expect(await knex.schema.hasColumn('runs', 'output_tokens')).toBe(false);
      expect(await knex('runs').first('id', 'steps_used')).toEqual({
        id: 'r1',
        steps_used: 2,
      });
    } finally {
      await knex.destroy();
    }
  });
});
