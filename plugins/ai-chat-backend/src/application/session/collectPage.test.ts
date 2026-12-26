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

import { collectPage, MAX_PAGE_READS } from './collectPage';

/** Rows 1..total, read by the number: the cursor is the last number read. */
function source(total: number) {
  const reads: { after: number | undefined; count: number }[] = [];
  const read = async (after: number | undefined, count: number) => {
    reads.push({ after, count });
    const first = (after ?? 0) + 1;
    return Array.from(
      { length: Math.max(0, Math.min(count, total - first + 1)) },
      (_, i) => first + i,
    );
  };
  return { read, reads };
}

const cursorOf = (row: number) => row;

describe('collectPage', () => {
  it('returns the rows up to the limit, and the cursor of the last one when more follow', async () => {
    const { read, reads } = source(10);
    expect(await collectPage({ limit: 4, read, cursorOf })).toEqual({
      items: [1, 2, 3, 4],
      next: 4,
    });
    // One more than the limit is read, to know whether anything follows.
    expect(reads).toEqual([{ after: undefined, count: 5 }]);
  });

  it('has no cursor on the last page, also when it is exactly full', async () => {
    const { read } = source(8);
    expect(await collectPage({ limit: 4, after: 4, read, cursorOf })).toEqual({
      items: [5, 6, 7, 8],
    });
    expect(await collectPage({ limit: 10, read, cursorOf })).toEqual({
      items: [1, 2, 3, 4, 5, 6, 7, 8],
    });
    expect(
      await collectPage({ limit: 3, read: source(0).read, cursorOf }),
    ).toEqual({
      items: [],
    });
  });

  it('reads every row once, page by page, with no gap and no repeat', async () => {
    const { read } = source(23);
    const seen: number[] = [];
    let after: number | undefined;
    for (let pages = 0; pages < 20; pages++) {
      const page = await collectPage({ limit: 5, after, read, cursorOf });
      seen.push(...page.items);
      if (page.next === undefined) break;
      after = page.next;
    }
    expect(seen).toEqual(Array.from({ length: 23 }, (_, i) => i + 1));
  });

  describe('with rows that the caller may not read', () => {
    const odd = async (rows: number[]) => rows.filter(row => row % 2 === 1);

    it('fills the page from the rows after the ones it left out', async () => {
      const { read } = source(30);
      expect(
        await collectPage({ limit: 4, read, keep: odd, cursorOf }),
      ).toEqual({
        items: [1, 3, 5, 7],
        next: 7,
      });
    });

    it('continues after the last row it read, so a left-out row is not read again', async () => {
      const { read } = source(12);
      // The rows after 7 are left out; the next page starts after 7 and the
      // first row it keeps is 9.
      const first = await collectPage({ limit: 4, read, keep: odd, cursorOf });
      const second = await collectPage({
        limit: 4,
        after: first.next,
        read,
        keep: odd,
        cursorOf,
      });
      expect([...first.items, ...second.items]).toEqual([1, 3, 5, 7, 9, 11]);
      expect(second.next).toBeUndefined();
    });

    it('moves the cursor over a batch that is left out in whole, and gives a short page when it stops', async () => {
      const none = async () => [];
      const { read, reads } = source(1000);
      const page = await collectPage({ limit: 10, read, keep: none, cursorOf });
      expect(page.items).toEqual([]);
      // 5 reads of 11 rows, 10 of them looked at each time.
      expect(reads).toHaveLength(MAX_PAGE_READS);
      expect(page.next).toBe(10 * MAX_PAGE_READS);
      // The next page starts there, so the list is not stuck.
      const again = await collectPage({
        limit: 10,
        after: page.next,
        read,
        cursorOf,
      });
      expect(again.items).toEqual(
        Array.from({ length: 10 }, (_, i) => 10 * MAX_PAGE_READS + 1 + i),
      );
    });

    it('has no cursor when everything that is left was left out', async () => {
      const { read } = source(4);
      expect(
        await collectPage({ limit: 10, read, keep: async () => [], cursorOf }),
      ).toEqual({ items: [] });
    });

    it('returns a short page with a cursor when the limit is reached in the middle of a batch', async () => {
      const { read } = source(9);
      // Rows 1..4 are read, the 3 odd ones kept up to the limit of 3 at row 5?
      // limit 3: batch 1..3 (3 rows read + 1 to see more) keeps 1, 3; the next
      // read starts after 3 and keeps 5, which fills the page.
      expect(
        await collectPage({ limit: 3, read, keep: odd, cursorOf }),
      ).toEqual({
        items: [1, 3, 5],
        next: 5,
      });
    });
  });
});
