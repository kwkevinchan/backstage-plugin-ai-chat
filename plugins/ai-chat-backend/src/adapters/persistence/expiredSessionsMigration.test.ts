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

describe('the migration of the expired sessions', () => {
  const config = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };
  const NOW = '2026-01-01T00:00:00.000Z';

  async function downTo(
    knex: Awaited<ReturnType<typeof createDb>>,
    last: string,
  ) {
    await knex.migrate.latest(config);
    for (;;) {
      const done = (await knex.migrate.list(config))[0] as { name: string }[];
      if (done[done.length - 1].name === last) return;
      await knex.migrate.down(config);
    }
  }

  it('cannot be undone while the table lists an expired session, and can once it is empty', async () => {
    const knex = await createDb();
    try {
      await downTo(knex, '20260113000000_expired_sessions.js');
      await knex('expired_sessions').insert({
        session_id: 's1',
        owner_ref: 'user:default/jane',
        agent_id: 'default',
        created_at: NOW,
        updated_at: NOW,
        expired_at: NOW,
        object_key: 's1.json',
      });
      await expect(knex.migrate.down(config)).rejects.toThrow(
        /cannot be undone until the table is empty/,
      );
      expect(await knex('expired_sessions').pluck('session_id')).toEqual([
        's1',
      ]);

      await knex('expired_sessions').delete();
      await knex.migrate.down(config);
      expect(await knex.schema.hasTable('expired_sessions')).toBe(false);
    } finally {
      await knex.destroy();
    }
  });
});
