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
import { ACTIVE_DELEGATION_STATUSES } from '../../domain';

/** How often a delete starts over when a run is inserted while it locks. */
export const DELETE_ATTEMPTS = 8;

/** Rolls the delete back so it can lock the new run before the session. */
export class DeleteRestart extends Error {
  constructor() {
    super('A run was inserted while the session was being deleted');
    this.name = 'DeleteRestart';
  }
}

/** Deletes the objects of deleted images, after the transaction commits. */
export type ReleasedObjects = {
  deleteReleased(keys: string[]): Promise<void>;
};

export async function runIdsForSession(
  trx: Knex.Transaction,
  sessionId: string,
): Promise<string[]> {
  const rows: { id: string }[] = await trx('runs')
    .where({ session_id: sessionId })
    .orderBy('id', 'asc')
    .select('id');
  return rows.map(row => row.id);
}

export function sameIds(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

export function isDeadlock(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '40P01'
  );
}

export async function hasActiveDelegation(
  trx: Knex.Transaction,
  sessionId: string,
  updatedSince?: string,
): Promise<boolean> {
  const query = trx('delegation_records')
    .where({ session_id: sessionId })
    .whereIn('status', ACTIVE_DELEGATION_STATUSES);
  if (updatedSince !== undefined) {
    query.andWhere('updated_at', '>=', updatedSince);
  }
  const active = await query.first('id');
  return Boolean(active);
}
