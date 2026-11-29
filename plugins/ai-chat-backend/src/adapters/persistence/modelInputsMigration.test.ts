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

describe('the migration of the model inputs', () => {
  const config = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };

  it('adds the two tables, and undoing it drops only those', async () => {
    const knex = await createDb();
    try {
      // The migrations before this one; later ones may follow it.
      for (;;) {
        const pending = (await knex.migrate.list(config))[1] as {
          file: string;
        }[];
        if (pending[0].file === '20260111000000_model_inputs.js') break;
        await knex.migrate.up(config);
      }
      expect(await knex.schema.hasTable('model_inputs')).toBe(false);
      await knex.migrate.up(config);
      expect(await knex.schema.hasTable('model_input_parts')).toBe(true);
      expect(await knex.schema.hasTable('model_inputs')).toBe(true);

      await knex.migrate.down(config);
      expect(await knex.schema.hasTable('model_input_parts')).toBe(false);
      expect(await knex.schema.hasTable('model_inputs')).toBe(false);
      expect(await knex.schema.hasTable('runs')).toBe(true);
      expect(await knex.schema.hasColumn('runs', 'input_tokens')).toBe(true);
    } finally {
      await knex.destroy();
    }
  });
});
