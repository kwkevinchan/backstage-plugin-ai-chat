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
  DelegationAlreadyActive,
  type Principal,
  type Session,
} from '../../domain';
import { UpdateSession } from './UpdateSession';

const alice: Principal = {
  userRef: 'user:default/alice',
  ownershipRefs: ['user:default/alice'],
  credentials: {} as Principal['credentials'],
};

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 's-1',
    ownerRef: alice.userRef,
    agentId: 'default',
    enabledToolsets: [],
    pinned: false,
    autoApproveTasks: false,
    autoApproveDelegation: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('UpdateSession', () => {
  it('throws DelegationAlreadyActive before updating session or cancelling waiting run when archiving with an active delegation', async () => {
    const session = makeSession();
    const update = jest.fn();
    const findActive = jest.fn().mockResolvedValue({
      id: 'run-1',
      status: 'waiting_approval',
    });
    const hasActiveDelegation = jest.fn().mockResolvedValue(true);

    const useCase = new UpdateSession({
      sessions: {
        get: jest.fn().mockResolvedValue(session),
        update,
      } as never,
      runs: { findActive } as never,
      agents: { toolsets: jest.fn(), agent: jest.fn() } as never,
      access: {
        canReadSession: jest.fn().mockResolvedValue(true),
        usableToolsets: jest.fn().mockResolvedValue([]),
      },
      hasActiveDelegation,
    });

    await expect(
      useCase.execute({
        principal: alice,
        sessionId: 's-1',
        patch: { archived: true },
      }),
    ).rejects.toBeInstanceOf(DelegationAlreadyActive);

    expect(hasActiveDelegation).toHaveBeenCalledWith('s-1');
    expect(update).not.toHaveBeenCalled();
    expect(findActive).not.toHaveBeenCalled();
  });

  it('allows archiving when no active delegation exists and allows unarchiving regardless', async () => {
    const activeSession = makeSession();
    const archivedSession = makeSession({
      archivedAt: '2026-01-02T00:00:00Z',
    });
    const update = jest
      .fn()
      .mockResolvedValueOnce(archivedSession)
      .mockResolvedValueOnce(activeSession);
    const hasActiveDelegation = jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const useCase = new UpdateSession({
      sessions: {
        get: jest
          .fn()
          .mockResolvedValueOnce(activeSession)
          .mockResolvedValueOnce(archivedSession),
        update,
      } as never,
      runs: { findActive: jest.fn().mockResolvedValue(undefined) } as never,
      agents: { toolsets: jest.fn(), agent: jest.fn() } as never,
      access: {
        canReadSession: jest.fn().mockResolvedValue(true),
        usableToolsets: jest.fn().mockResolvedValue([]),
      },
      hasActiveDelegation,
    });

    const resArchived = await useCase.execute({
      principal: alice,
      sessionId: 's-1',
      patch: { archived: true },
    });
    expect(resArchived.archivedAt).toBeDefined();

    // Unarchiving (archived: false) must not be blocked by hasActiveDelegation.
    const resUnarchived = await useCase.execute({
      principal: alice,
      sessionId: 's-1',
      patch: { archived: false },
    });
    expect(resUnarchived.archivedAt).toBeUndefined();
    expect(hasActiveDelegation).toHaveBeenCalledTimes(1);
  });
});
