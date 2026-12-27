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

import { allowsSessionRead, isSessionOwner, type Session } from '../../domain';
import type { AccessControl } from '../ports';
import { ListSessions } from './ListSessions';

const ownerOrShareAccess: AccessControl = {
  canReadSession: async ({ session: target, principal, shares }) =>
    allowsSessionRead(target, principal, shares),
  canCancelRun: async ({ session: target, principal }) =>
    isSessionOwner(target, principal.userRef),
  usableToolsets: async ({ toolsetIds }) => [...toolsetIds],
};

const jane = { userRef: 'user:default/jane' } as any;

const session = (id: string): Session => ({
  id,
  ownerRef: 'user:default/jane',
  agentId: 'default',
  enabledToolsets: [],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const active = (
  sessionId: string,
  status: 'running' | 'waiting_approval' | 'completed',
) => ({ id: `run-${sessionId}`, sessionId, status });

describe('ListSessions', () => {
  it('adds the activity of the active run', async () => {
    const sessions = [session('s-run'), session('s-wait'), session('s-idle')];
    const findActiveForSessions = jest.fn(async (ids: readonly string[]) => {
      expect(ids).toEqual(['s-run', 's-wait', 's-idle']);
      return [
        active('s-run', 'running'),
        active('s-wait', 'waiting_approval'),
        active('s-idle', 'completed'),
      ];
    });
    const useCase = new ListSessions({
      sessions: {
        listByOwner: async () => sessions,
      } as any,
      access: ownerOrShareAccess,
      runs: { findActiveForSessions } as any,
      items: { firstUserMessageTexts: async () => new Map() },
    });

    const { items: listed } = await useCase.execute({ principal: jane });

    expect(listed.map(item => [item.id, item.activity])).toEqual([
      ['s-run', 'running'],
      ['s-wait', 'waiting_approval'],
      ['s-idle', undefined],
    ]);
  });

  it('derives a truncated previewTitle from the first user message for untitled sessions', async () => {
    const longText =
      '   Please   check   why the payments service is restarting repeatedly in production right now   ';
    const sessions = [
      { ...session('s-titled'), title: 'Existing title' },
      session('s-short'),
      session('s-long'),
      session('s-empty'),
    ];
    const firstUserMessageTexts = jest.fn(async (ids: readonly string[]) => {
      expect(ids).toEqual(['s-short', 's-long', 's-empty']);
      return new Map<string, string>([
        ['s-short', '  list\nservices  '],
        ['s-long', longText],
      ]);
    });

    const useCase = new ListSessions({
      sessions: { listByOwner: async () => sessions } as any,
      access: ownerOrShareAccess,
      runs: { findActiveForSessions: async () => [] } as any,
      items: { firstUserMessageTexts },
    });

    const { items: listed } = await useCase.execute({ principal: jane });

    expect(firstUserMessageTexts).toHaveBeenCalledTimes(1);
    expect(
      listed.map(item => [item.id, item.title, item.previewTitle]),
    ).toEqual([
      ['s-titled', 'Existing title', undefined],
      ['s-short', undefined, 'list services'],
      [
        's-long',
        undefined,
        'Please check why the payments service is restarting repeated…',
      ],
      ['s-empty', undefined, undefined],
    ]);
  });

  describe('pages', () => {
    /** `total` sessions read in the order of the list, like the repository does. */
    function repository(total: number) {
      const all = Array.from({ length: total }, (_, i) => ({
        ...session(`s-${String(i).padStart(3, '0')}`),
        pinned: i < 2,
        updatedAt: `2026-02-01T00:00:${String(59 - (i % 60)).padStart(
          2,
          '0',
        )}.000Z`,
      }));
      const listByOwner = jest.fn(
        async (
          _owner: string,
          opts: {
            limit?: number;
            after?: { pinned: boolean; updatedAt: string; id: string };
          },
        ) => {
          const from = opts.after
            ? all.findIndex(s => s.id === opts.after!.id) + 1
            : 0;
          return all.slice(from, from + (opts.limit ?? all.length));
        },
      );
      return { all, listByOwner };
    }

    function useCaseOver(listByOwner: jest.Mock) {
      return new ListSessions({
        sessions: { listByOwner } as any,
        access: { canReadSession: async () => true } as any,
        runs: { findActiveForSessions: async () => [] } as any,
        items: { firstUserMessageTexts: async () => new Map() },
      });
    }

    it('gives 50 sessions when no limit is asked, and the cursor of the page after them', async () => {
      const { all, listByOwner } = repository(120);
      const page = await useCaseOver(listByOwner).execute({ principal: jane });
      expect(page.items.map(s => s.id)).toEqual(
        all.slice(0, 50).map(s => s.id),
      );
      expect(page.next).toEqual({
        pinned: false,
        updatedAt: all[49].updatedAt,
        id: all[49].id,
      });
      // One more than the page is read, to see whether another page follows.
      expect(listByOwner).toHaveBeenCalledWith('user:default/jane', {
        includeArchived: undefined,
        limit: 51,
        query: undefined,
      });
    });

    it('reads the pages one after the other and reaches every session once', async () => {
      const { all, listByOwner } = repository(23);
      const useCase = useCaseOver(listByOwner);
      const seen: string[] = [];
      let after;
      for (let pages = 0; pages < 10; pages++) {
        const page: Awaited<ReturnType<ListSessions['execute']>> =
          await useCase.execute({ principal: jane, limit: 10, after });
        seen.push(...page.items.map(s => s.id));
        if (!page.next) break;
        after = page.next;
      }
      expect(seen).toEqual(all.map(s => s.id));
    });

    it('has no cursor on the last page', async () => {
      const { listByOwner } = repository(10);
      const page = await useCaseOver(listByOwner).execute({
        principal: jane,
        limit: 10,
      });
      expect(page.items).toHaveLength(10);
      expect(page.next).toBeUndefined();
    });

    it('reads the active runs and the previews of the page only, not of the whole list', async () => {
      const { listByOwner } = repository(300);
      const findActiveForSessions = jest.fn(async (_ids: string[]) => []);
      const firstUserMessageTexts = jest.fn(
        async (_ids: string[]) => new Map<string, string>(),
      );
      await new ListSessions({
        sessions: { listByOwner } as any,
        access: { canReadSession: async () => true } as any,
        runs: { findActiveForSessions } as any,
        items: { firstUserMessageTexts },
      }).execute({ principal: jane, limit: 200 });
      expect(findActiveForSessions.mock.calls[0][0]).toHaveLength(200);
      expect(firstUserMessageTexts.mock.calls[0][0]).toHaveLength(200);
    });

    it('does not cut the preview in the middle of an emoji (6-03)', async () => {
      const text = `${'x'.repeat(59)}😀 and more`;
      const useCase = new ListSessions({
        sessions: { listByOwner: async () => [session('s-emoji')] } as any,
        access: { canReadSession: async () => true } as any,
        runs: { findActiveForSessions: async () => [] } as any,
        items: {
          firstUserMessageTexts: async () => new Map([['s-emoji', text]]),
        },
      });
      const { items } = await useCase.execute({ principal: jane });
      expect(items[0].previewTitle).toBe(`${'x'.repeat(59)}…`);
      expect(Buffer.from(items[0].previewTitle ?? '').toString()).toBe(
        items[0].previewTitle,
      );
    });

    describe('with sessions the policy does not let the caller read', () => {
      const denyOdd = {
        canReadSession: async (input: { session: { id: string } }) =>
          Number(input.session.id.slice(2)) % 2 === 0,
      };
      const make = (listByOwner: jest.Mock) =>
        new ListSessions({
          sessions: { listByOwner } as any,
          access: denyOdd as any,
          runs: { findActiveForSessions: async () => [] } as any,
          items: { firstUserMessageTexts: async () => new Map() },
        });

      it('fills a page from the next read, and the cursor is the last row read', async () => {
        const { listByOwner } = repository(40);
        const page = await make(listByOwner).execute({
          principal: jane,
          limit: 5,
        });
        // s-000 s-002 ... s-008 are the five that are readable.
        expect(page.items.map(s => s.id)).toEqual([
          's-000',
          's-002',
          's-004',
          's-006',
          's-008',
        ]);
        expect(page.next?.id).toBe('s-008');
      });

      it('reaches every readable session once, whatever the page size, and never gets stuck', async () => {
        for (const limit of [1, 3, 7, 50]) {
          const { all, listByOwner } = repository(40);
          const useCase = make(listByOwner);
          const seen: string[] = [];
          let after;
          let reads = 0;
          for (; reads < 200; reads++) {
            const page: Awaited<ReturnType<ListSessions['execute']>> =
              await useCase.execute({ principal: jane, limit, after });
            seen.push(...page.items.map(s => s.id));
            if (!page.next) break;
            after = page.next;
          }
          expect(reads).toBeLessThan(200);
          expect(seen).toEqual(
            all.filter((_, i) => i % 2 === 0).map(s => s.id),
          );
        }
      });

      it('returns an empty page with a cursor when a long run of sessions is denied, and goes on from it', async () => {
        const { all, listByOwner } = repository(60);
        const denyFirst = {
          canReadSession: async (input: { session: { id: string } }) =>
            Number(input.session.id.slice(2)) >= 50,
        };
        const useCase = new ListSessions({
          sessions: { listByOwner } as any,
          access: denyFirst as any,
          runs: { findActiveForSessions: async () => [] } as any,
          items: { firstUserMessageTexts: async () => new Map() },
        });
        const first = await useCase.execute({ principal: jane, limit: 2 });
        // Five reads of two rows (one more is read to see what follows), all denied: the page is empty, the cursor moves on.
        expect(first.items).toEqual([]);
        expect(first.next?.id).toBe(all[9].id);
        const next = await useCase.execute({
          principal: jane,
          limit: 2,
          after: first.next,
        });
        expect(next.next?.id).toBe(all[19].id);
      });
    });
  });

  it('leaves out the sessions the policy does not let the caller read, with no preview read for them', async () => {
    const sessions = [session('s-ok'), session('s-denied')];
    const firstUserMessageTexts = jest.fn(
      async (_ids: readonly string[]) =>
        new Map([
          ['s-ok', 'fine'],
          ['s-denied', 'a private question'],
        ]),
    );
    const findActiveForSessions = jest.fn(
      async (_ids: readonly string[]) => [],
    );
    const useCase = new ListSessions({
      sessions: { listByOwner: async () => sessions } as any,
      access: {
        canReadSession: async (input: { session: { id: string } }) =>
          input.session.id !== 's-denied',
      } as any,
      runs: { findActiveForSessions } as any,
      items: { firstUserMessageTexts },
    });

    const listed = await useCase.execute({ principal: jane });

    expect(listed.items.map(item => item.id)).toEqual(['s-ok']);
    expect(firstUserMessageTexts).toHaveBeenCalledWith(['s-ok']);
    expect(findActiveForSessions).toHaveBeenCalledWith(['s-ok']);
    expect(JSON.stringify(listed.items)).not.toContain('private question');

    const denyAll = new ListSessions({
      sessions: { listByOwner: async () => sessions } as any,
      access: { canReadSession: async () => false } as any,
      runs: { findActiveForSessions } as any,
      items: { firstUserMessageTexts },
    });
    await expect(denyAll.execute({ principal: jane })).resolves.toEqual({
      items: [],
    });
  });
});
