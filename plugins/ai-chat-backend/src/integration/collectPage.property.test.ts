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

import fc from 'fast-check';
import {
  decodeExpiredSessionCursor,
  decodeSessionCursor,
  encodeExpiredSessionCursor,
  encodeSessionCursor,
} from '../adapters/http/listCursor';
import { collectPage } from '../application/session/collectPage';

const SEED = 20261209;

type Row = {
  id: string;
  pinned: boolean;
  updatedAt: string;
  readable: boolean;
};

type Cursor = {
  pinned: boolean;
  updatedAt: string;
  id: string;
};

function compareRows(a: Cursor, b: Cursor): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt > b.updatedAt ? -1 : 1;
  }
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

describe('listCursor & collectPage property-based invariants', () => {
  it('round-trips valid session and expired-session cursors and never throws on arbitrary strings', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc
          .integer({ min: 1700000000000, max: 1800000000000 })
          .map(t => new Date(t).toISOString()),
        fc.stringMatching(/^[a-zA-Z0-9_-]{1,32}$/),
        fc.string(),
        (pinned, ts, id, arbitrary) => {
          const encoded = encodeSessionCursor({ pinned, updatedAt: ts, id });
          expect(decodeSessionCursor(encoded)).toEqual({
            pinned,
            updatedAt: ts,
            id,
          });

          const expEncoded = encodeExpiredSessionCursor({
            expiredAt: ts,
            sessionId: id,
          });
          expect(decodeExpiredSessionCursor(expEncoded)).toEqual({
            expiredAt: ts,
            sessionId: id,
          });

          expect(() => decodeSessionCursor(arbitrary)).not.toThrow();
          expect(() => decodeExpiredSessionCursor(arbitrary)).not.toThrow();
        },
      ),
      { seed: SEED, numRuns: 120 },
    );
  });

  it('matches full sorted-and-filtered result across arbitrary timestamps, permission drops, and page sizes', async () => {
    const rowArb = fc.record({
      pinned: fc.boolean(),
      // Small timestamp pool intentionally creates frequent updatedAt collisions
      tsBucket: fc.integer({ min: 0, max: 4 }),
      readable: fc.boolean(),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(rowArb, { minLength: 0, maxLength: 40 }),
        fc.integer({ min: 1, max: 10 }),
        async (rawRows, limit) => {
          const allRows: Row[] = rawRows
            .map((r, idx) => ({
              id: `sess-${String(idx).padStart(3, '0')}`,
              pinned: r.pinned,
              updatedAt: `2026-01-01T00:00:0${r.tsBucket}.000Z`,
              readable: r.readable,
            }))
            .sort(compareRows);

          const expectedIds = allRows.filter(r => r.readable).map(r => r.id);

          const collectedIds: string[] = [];
          let cursor: Cursor | undefined;
          for (let guard = 0; guard < 100; guard += 1) {
            const page = await collectPage<Row, Cursor>({
              limit,
              after: cursor,
              read: async (after, count) => {
                const remaining = after
                  ? allRows.filter(r => compareRows(r, after) > 0)
                  : allRows;
                return remaining.slice(0, count);
              },
              keep: async batch => batch.filter(r => r.readable),
              cursorOf: row => ({
                pinned: row.pinned,
                updatedAt: row.updatedAt,
                id: row.id,
              }),
            });

            expect(page.items.length).toBeLessThanOrEqual(limit);
            collectedIds.push(...page.items.map(r => r.id));

            if (!page.next) {
              break;
            }
            // Cursor must strictly advance so pagination always terminates
            if (cursor && compareRows(page.next, cursor) <= 0) {
              throw new Error(
                `cursor did not advance: prev=${JSON.stringify(
                  cursor,
                )} next=${JSON.stringify(page.next)}`,
              );
            }
            cursor = page.next;
          }

          expect(collectedIds).toEqual(expectedIds);
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});
