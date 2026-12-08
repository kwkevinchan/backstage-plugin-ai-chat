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

/** How many rows a list returns when the caller gives no `limit`. */
export const DEFAULT_LIST_LIMIT = 50;

/**
 * How many times `collectPage` reads on while a whole read is left out by
 * `keep`. It bounds the work of one request when many rows are not readable
 * by the caller.
 */
export const MAX_PAGE_READS = 5;

/** One page of a list, and where the next one starts. */
export type Page<Row, Cursor> = {
  items: Row[];
  /** Absent when there is nothing after `items`. */
  next?: Cursor;
};

/**
 * Reads one page of a list that is ordered by a key and read with a cursor.
 *
 * `read(after, count)` returns the rows after the cursor `after` (the start
 * when it is undefined), at most `count`. `keep` returns the rows of a batch
 * that the caller may see; it leaves out the others without an error, and it
 * keeps the order. The page has up to `limit` rows that `keep` kept.
 *
 * The cursor of the next page is the key of the last row that was *read*, not
 * of the last one kept. A row that `keep` left out is therefore never read
 * again, and a page of rows that were all left out does not stop the list.
 * When a batch is left out in whole, the next batch is read, up to
 * {@link MAX_PAGE_READS} batches; a page can come back with fewer than `limit`
 * rows, even none, with a `next` to go on from.
 */
export async function collectPage<Row, Cursor>(input: {
  limit: number;
  after?: Cursor;
  read(after: Cursor | undefined, count: number): Promise<Row[]>;
  keep?(rows: Row[]): Promise<Row[]>;
  cursorOf(row: Row): Cursor;
}): Promise<Page<Row, Cursor>> {
  const { limit, read, keep, cursorOf } = input;
  const items: Row[] = [];
  let after = input.after;
  for (let reads = 0; reads < MAX_PAGE_READS; reads++) {
    // One more than `limit`, to know whether anything follows.
    const rows = await read(after, limit + 1);
    const batch = rows.slice(0, limit);
    const more = rows.length > limit;
    const kept = new Set(keep ? await keep(batch) : batch);
    for (let index = 0; index < batch.length; index++) {
      const row = batch[index];
      if (!kept.has(row)) continue;
      items.push(row);
      if (items.length === limit) {
        const hasRowsAfter = index < batch.length - 1 || more;
        return hasRowsAfter ? { items, next: cursorOf(row) } : { items };
      }
    }
    if (!more) return { items };
    after = cursorOf(batch[batch.length - 1]);
  }
  return after === undefined ? { items } : { items, next: after };
}
