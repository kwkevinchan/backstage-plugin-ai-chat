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

import { mockServices } from '@backstage/backend-test-utils';
import type { Knex } from 'knex';
import { ensureMemoryPgVectorSchema } from './pgMemoryVectorSchema';

/** A database with the extension installed and no embedding column yet. */
function fakeDb() {
  const statements: string[] = [];
  let hasColumn = false;
  const db = {
    raw: async (sql: string) => {
      statements.push(sql);
      if (sql.includes('pg_extension')) return { rows: [{}] };
      if (sql.includes('ADD COLUMN')) hasColumn = true;
      if (sql.includes('information_schema.columns')) {
        return { rows: hasColumn ? [{}] : [] };
      }
      return { rows: [] };
    },
  } as unknown as Knex;
  const hnsw = () => statements.filter(sql => sql.includes('USING hnsw'));
  return { db, hnsw };
}

describe('ensureMemoryPgVectorSchema', () => {
  it.each([1536, 2000])('creates the HNSW index at %i dimensions', async n => {
    const { db, hnsw } = fakeDb();
    await ensureMemoryPgVectorSchema(db, n);
    expect(hnsw()).toHaveLength(1);
  });

  it('creates no HNSW index above 2000 dimensions and logs why', async () => {
    const { db, hnsw } = fakeDb();
    const logger = mockServices.logger.mock();
    await expect(
      ensureMemoryPgVectorSchema(db, 3072, logger),
    ).resolves.toBeUndefined();
    expect(hnsw()).toHaveLength(0);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('3072'));
  });
});
