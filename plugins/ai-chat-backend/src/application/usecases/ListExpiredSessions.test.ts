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

import type { Principal } from '../../domain';
import type { ExpiredSessionEntry } from '../ports';
import { ListExpiredSessions } from './ListExpiredSessions';

const jane: Principal = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
  credentials: {},
};

const entry = (n: number): ExpiredSessionEntry => ({
  sessionId: `s-${String(n).padStart(3, '0')}`,
  ownerRef: 'user:default/jane',
  agentId: 'default',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  expiredAt: `2026-04-01T00:00:${String(59 - (n % 60)).padStart(2, '0')}.000Z`,
  objectKey: `s-${n}.json`,
});

function useCaseOver(
  total: number,
  canRead: (id: string) => boolean = () => true,
) {
  const all = Array.from({ length: total }, (_, i) => entry(i));
  const listByOwner = jest.fn(
    async (
      _owner: string,
      opts?: { limit?: number; after?: { sessionId: string } },
    ) => {
      const from = opts?.after
        ? all.findIndex(e => e.sessionId === opts.after!.sessionId) + 1
        : 0;
      return all.slice(from, from + (opts?.limit ?? all.length));
    },
  );
  const useCase = new ListExpiredSessions({
    access: {
      canReadSession: async (input: { session: { id: string } }) =>
        canRead(input.session.id),
    } as any,
    expired: {
      sessions: { listByOwner, get: jest.fn() },
      store: { write: jest.fn(), read: jest.fn() },
    },
  });
  return { all, listByOwner, useCase };
}

describe('ListExpiredSessions', () => {
  it('is disabled and empty without a store', async () => {
    expect(
      await new ListExpiredSessions({
        access: { canReadSession: async () => true } as any,
      }).execute({ principal: jane }),
    ).toEqual({ enabled: false, items: [] });
  });

  it('gives 50 entries when no limit is asked, and the cursor of the page after them', async () => {
    const { all, useCase } = useCaseOver(70);
    const page = await useCase.execute({ principal: jane });
    expect(page.enabled).toBe(true);
    expect(page.items.map(e => e.sessionId)).toEqual(
      all.slice(0, 50).map(e => e.sessionId),
    );
    expect(page.next).toEqual({
      expiredAt: all[49].expiredAt,
      sessionId: all[49].sessionId,
    });
  });

  it('reads the pages one after the other and reaches every entry once', async () => {
    const { all, useCase } = useCaseOver(25);
    const seen: string[] = [];
    let after;
    for (let pages = 0; pages < 10; pages++) {
      const page: Awaited<ReturnType<ListExpiredSessions['execute']>> =
        await useCase.execute({ principal: jane, limit: 10, after });
      seen.push(...page.items.map(e => e.sessionId));
      if (!page.next) break;
      after = page.next;
    }
    expect(seen).toEqual(all.map(e => e.sessionId));
  });

  it('has no cursor on the last page', async () => {
    const { useCase } = useCaseOver(5);
    expect((await useCase.execute({ principal: jane })).next).toBeUndefined();
  });

  it('leaves out the entries the policy does not let the caller read, and still reaches every other one once', async () => {
    const { all, useCase } = useCaseOver(
      40,
      id => Number(id.slice(2)) % 3 !== 0,
    );
    const seen: string[] = [];
    let after;
    let pages = 0;
    for (; pages < 100; pages++) {
      const page: Awaited<ReturnType<ListExpiredSessions['execute']>> =
        await useCase.execute({ principal: jane, limit: 4, after });
      seen.push(...page.items.map(e => e.sessionId));
      if (!page.next) break;
      after = page.next;
    }
    expect(pages).toBeLessThan(100);
    expect(seen).toEqual(
      all.filter((_, i) => i % 3 !== 0).map(e => e.sessionId),
    );
  });
});
