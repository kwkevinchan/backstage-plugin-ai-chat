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

import type { Session } from '../../domain';
import { OwnerOrShareAccessControl } from '../OwnerOrShareAccessControl';
import { ListSessions } from './ListSessions';

const jane = { userRef: 'user:default/jane' } as any;

const session = (id: string): Session => ({
  id,
  ownerRef: 'user:default/jane',
  agentId: 'default',
  enabledToolsets: [],
  pinned: false,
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
      access: new OwnerOrShareAccessControl(),
      runs: { findActiveForSessions } as any,
      items: { firstUserMessageTexts: async () => new Map() },
    });

    const listed = await useCase.execute({ principal: jane });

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
      access: new OwnerOrShareAccessControl(),
      runs: { findActiveForSessions: async () => [] } as any,
      items: { firstUserMessageTexts },
    });

    const listed = await useCase.execute({ principal: jane });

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

    expect(listed.map(item => item.id)).toEqual(['s-ok']);
    expect(firstUserMessageTexts).toHaveBeenCalledWith(['s-ok']);
    expect(findActiveForSessions).toHaveBeenCalledWith(['s-ok']);
    expect(JSON.stringify(listed)).not.toContain('private question');

    const denyAll = new ListSessions({
      sessions: { listByOwner: async () => sessions } as any,
      access: { canReadSession: async () => false } as any,
      runs: { findActiveForSessions } as any,
      items: { firstUserMessageTexts },
    });
    await expect(denyAll.execute({ principal: jane })).resolves.toEqual([]);
  });
});
