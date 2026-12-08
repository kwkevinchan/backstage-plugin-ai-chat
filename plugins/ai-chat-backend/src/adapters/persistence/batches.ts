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

/**
 * How many values one `WHERE ... IN (...)` or one `DELETE` takes. SQLite
 * allows 999 parameters in a statement on older builds and PostgreSQL 65535;
 * a batch of this size is under both with room for the other conditions.
 */
export const IN_BATCH = 500;

/**
 * How many item rows one `INSERT` writes. An item has 7 columns, so 100 rows
 * are 700 parameters, under the 999 of SQLite, and under the 500 rows that
 * SQLite takes in one multi-row insert.
 */
export const ITEM_INSERT_BATCH = 100;

/** `values` in parts of at most `size`, in order. */
export function batchesOf<T>(
  values: readonly T[],
  size: number = IN_BATCH,
): T[][] {
  const batches: T[][] = [];
  for (let at = 0; at < values.length; at += size) {
    batches.push(values.slice(at, at + size));
  }
  return batches;
}

/**
 * Runs `query` for each part of `values` (one after the other, in the same
 * connection when the caller is in a transaction) and returns all rows.
 */
export async function selectInBatches<T, R>(
  values: readonly T[],
  query: (batch: T[]) => PromiseLike<R[]>,
  size: number = IN_BATCH,
): Promise<R[]> {
  const rows: R[] = [];
  for (const batch of batchesOf(values, size)) {
    rows.push(...(await query(batch)));
  }
  return rows;
}
