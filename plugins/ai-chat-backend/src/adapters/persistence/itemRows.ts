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

import {
  DuplicateItem,
  type AttachmentRef,
  type Clock,
  type Item,
  type ItemDraft,
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import { batchesOf, ITEM_INSERT_BATCH } from './batches';
import { InsertLimitReached, TooManyImageBytes } from '../../domain';

/* The order of the locks of a transaction is at the top of `runRows.ts`. */

export type ItemRow = {
  session_id: string;
  seq: number;
  run_id: string | null;
  kind: string;
  payload: string;
  dedupe_key: string | null;
  created_at: string;
};

/**
 * Adds `count` to `sessions.next_seq` in one UPDATE and returns the first
 * number of the batch. The UPDATE locks the row of the session, so the writes
 * to one session go one after the other and take consecutive numbers; a
 * rolled back transaction gives its numbers back.
 */
export async function reserveSeq(
  trx: Knex.Transaction,
  sessionId: string,
  count: number,
): Promise<number> {
  const [{ next_seq: nextSeq }] = await trx('sessions')
    .where({ id: sessionId })
    .update({ next_seq: trx.raw('next_seq + ?', [count]) })
    .returning('next_seq');
  return nextSeq - count;
}

/**
 * Writes the drafts from `firstSeq` on, in the transaction of the caller.
 * Refuses a key that is in the log already, or twice in the batch
 * (`DuplicateItem`).
 */
export async function writeItems(
  trx: Knex.Transaction,
  clock: Clock,
  input: {
    sessionId: string;
    runId?: string;
    firstSeq: number;
    drafts: ItemDraft[];
    keys: (string | undefined)[];
  },
): Promise<Item[]> {
  const { sessionId, runId, firstSeq, drafts, keys } = input;
  await refuseDuplicates(trx, sessionId, keys);
  const createdAt = clock.now().toISOString();
  const rows: ItemRow[] = drafts.map((draft, index) => {
    const { kind, ...rest } = draft;
    return {
      session_id: sessionId,
      seq: firstSeq + index,
      run_id: runId ?? null,
      kind,
      payload: JSON.stringify(rest),
      dedupe_key: keys[index] ?? null,
      created_at: createdAt,
    };
  });
  // In parts: one statement with every row passes the limit of parameters of
  // the database for a long session (a copy of one, for example).
  for (const part of batchesOf(rows, ITEM_INSERT_BATCH)) {
    await trx('items').insert(part);
  }
  await trx('sessions')
    .where({ id: sessionId })
    .update({ updated_at: createdAt });
  return rows.map(toItem);
}

async function refuseDuplicates(
  trx: Knex.Transaction,
  sessionId: string,
  keys: (string | undefined)[],
): Promise<void> {
  const wanted = keys.filter((key): key is string => key !== undefined);
  const seen = new Set<string>();
  for (const key of wanted) {
    if (seen.has(key)) throw new DuplicateItem(key);
    seen.add(key);
  }
  for (const part of batchesOf(wanted)) {
    const existing = await trx('items')
      .where({ session_id: sessionId })
      .whereIn('dedupe_key', part)
      .first<{ dedupe_key: string }>('dedupe_key');
    if (existing) throw new DuplicateItem(existing.dedupe_key);
  }
}

/** The first message of the run does not count: the run may take `maxInsertsPerRun` more. */
export async function checkInsertLimit(
  trx: Knex.Transaction,
  sessionId: string,
  runId: string,
  maxInsertsPerRun: number,
): Promise<void> {
  const [{ n }] = await trx('items')
    .where({ session_id: sessionId, run_id: runId, kind: 'user_message' })
    .count({ n: '*' });
  // PostgreSQL gives a count as text, SQLite as a number.
  if (Number(n) - 1 >= maxInsertsPerRun) {
    throw new InsertLimitReached(runId, maxInsertsPerRun);
  }
}

/** The images of the user messages of the run, with `attachments`, are within the limit. */
export async function checkImageBytes(
  trx: Knex.Transaction,
  sessionId: string,
  runId: string,
  attachments: readonly AttachmentRef[] | undefined,
  maxImageBytesPerInput: number,
): Promise<void> {
  if (!attachments?.length) return;
  const rows = await trx('items')
    .where({ session_id: sessionId, run_id: runId, kind: 'user_message' })
    .select<{ payload: string }[]>('payload');
  const bytesOf = (refs?: readonly { size: number }[]) =>
    (refs ?? []).reduce((sum, ref) => sum + ref.size, 0);
  const total = rows.reduce(
    (sum, row) =>
      sum +
      bytesOf(
        (JSON.parse(row.payload) as { attachments?: { size: number }[] })
          .attachments,
      ),
    bytesOf(attachments),
  );
  if (total > maxImageBytesPerInput) {
    throw new TooManyImageBytes(runId, maxImageBytesPerInput);
  }
}

export function toItem(row: ItemRow): Item {
  return {
    ...JSON.parse(row.payload),
    kind: row.kind,
    sessionId: row.session_id,
    seq: row.seq,
    ...(row.run_id !== null && { runId: row.run_id }),
    createdAt: row.created_at,
  } as Item;
}
