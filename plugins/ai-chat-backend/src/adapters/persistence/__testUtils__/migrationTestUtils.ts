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

import type { Knex } from 'knex';

/**
 * Rolls migrations down one step at a time until `migrationName` (for example
 * `'20260106000000_shares.js'`) has been undone, regardless of how many newer
 * migrations exist after it.
 */
export async function rollbackPast(
  knex: Knex,
  config: Knex.MigratorConfig,
  migrationName: string,
): Promise<void> {
  const [initialCompleted] = (await knex.migrate.list(config)) as [
    readonly { name?: string }[] | readonly string[],
    unknown,
  ];
  const names = (entries: readonly ({ name?: string } | string)[]): string[] =>
    entries.map(e => (typeof e === 'string' ? e : e.name ?? ''));

  if (!names(initialCompleted).includes(migrationName)) {
    throw new Error(
      `Migration ${migrationName} is not currently applied; cannot roll back past it`,
    );
  }

  for (let step = 0; step < 100; step += 1) {
    await knex.migrate.down(config);
    const [completed] = (await knex.migrate.list(config)) as [
      readonly ({ name?: string } | string)[],
      unknown,
    ];
    if (!names(completed).includes(migrationName)) {
      return;
    }
  }

  throw new Error(`Did not roll back past migration ${migrationName}`);
}
