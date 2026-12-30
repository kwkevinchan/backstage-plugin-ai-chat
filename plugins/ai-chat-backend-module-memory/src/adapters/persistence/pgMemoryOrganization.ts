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
import type { MemoryRecord } from '../../domain/memory';
import {
  computeMergedMemoryFields,
  findOrganizationConflicts,
  type ApplyOrganizationResult,
  type OrganizeChangeInput,
} from '../../domain/organization';
import {
  TABLE,
  contentColumns,
  rowToRecord,
  type MemoryRow,
} from './memoryRow';

/**
 * Applies validated organization changes in `trx`. It locks the source
 * memories first, and writes nothing when one of them changed.
 */
export async function applyOrganizationChanges(
  trx: Knex.Transaction,
  user: string,
  changes: readonly OrganizeChangeInput[],
  now: Date,
  embeddingsByIndex?: ReadonlyMap<number, readonly number[] | null>,
  vectorSchema?: string,
): Promise<ApplyOrganizationResult> {
  const allIds = Array.from(
    new Set(changes.flatMap(c => c.sources.map(s => s.id))),
  ).sort((a, b) => a.localeCompare(b));

  const lockedRows = await trx<MemoryRow>(TABLE)
    .where('user_ref', user)
    .whereIn('id', allIds)
    .orderBy('id', 'asc')
    .forUpdate();

  const byId = new Map<string, MemoryRecord>();
  for (const row of lockedRows) {
    byId.set(row.id, rowToRecord(row));
  }

  const conflictIndices = findOrganizationConflicts(
    changes,
    id => byId.get(id),
    now,
  );
  if (conflictIndices.length > 0) {
    return { status: 'conflict', conflictIndices };
  }

  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const nextEmbedding = embeddingsByIndex?.has(i)
      ? embeddingsByIndex.get(i)
      : undefined;

    if (change.type === 'merge') {
      const sourceRecords = change.sources.map(src => byId.get(src.id)!);
      const { keeperId, absorbedIds, merged } = computeMergedMemoryFields(
        sourceRecords,
        change.content,
      );

      // Delete absorbed rows directly inside the transaction instead of
      // calling delete(), which cascades through merged_from_ids.
      if (absorbedIds.length > 0) {
        await trx(TABLE)
          .where('user_ref', user)
          .whereIn('id', absorbedIds)
          .delete();
      }

      await trx(TABLE)
        .where({ user_ref: user, id: keeperId })
        .update({
          ...contentColumns(trx, merged.content, nextEmbedding, vectorSchema),
          source: merged.source,
          kind: merged.kind,
          pinned: merged.pinned,
          last_used_at: merged.lastUsedAt,
          expires_at: merged.expiresAt ?? null,
          use_count: merged.useCount,
          merged_from_ids: JSON.stringify(merged.mergedFromIds),
        });
    } else if (change.type === 'rewrite') {
      const targetId = change.sources[0].id;
      await trx(TABLE)
        .where({ user_ref: user, id: targetId })
        .update(
          contentColumns(trx, change.content, nextEmbedding, vectorSchema),
        );
    } else {
      const targetId = change.sources[0].id;
      await trx(TABLE).where({ user_ref: user, id: targetId }).delete();
    }
  }

  return { status: 'applied' };
}
