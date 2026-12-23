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

import { InputError } from '@backstage/errors';
import type { Principal, Session } from '../../../domain';
import { SharesController } from './shares';

const alice: Principal = {
  userRef: 'user:default/alice',
  ownershipRefs: ['user:default/alice'],
  credentials: {} as Principal['credentials'],
};

const forkedSession: Session = {
  id: 's-forked',
  ownerRef: 'user:default/alice',
  agentId: 'default',
  title: 'Original',
  enabledToolsets: ['read'],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function makeController() {
  const forkExecute = jest.fn(async () => forkedSession);
  const controller = new SharesController({
    listShares: { execute: jest.fn() },
    searchShareRecipients: { execute: jest.fn() },
    shareSession: { execute: jest.fn() },
    updateShare: { execute: jest.fn() },
    revokeShare: { execute: jest.fn() },
    forkSession: { execute: forkExecute },
  });
  return { controller, forkExecute };
}

describe('SharesController.fork', () => {
  it('accepts an omitted or empty body and forks the full session', async () => {
    const { controller, forkExecute } = makeController();
    await controller.fork(alice, 's-1');
    await controller.fork(alice, 's-1', {});
    expect(forkExecute).toHaveBeenNthCalledWith(1, {
      principal: alice,
      sessionId: 's-1',
    });
    expect(forkExecute).toHaveBeenNthCalledWith(2, {
      principal: alice,
      sessionId: 's-1',
    });
  });

  it('passes valid upToSeq through to ForkSession', async () => {
    const { controller, forkExecute } = makeController();
    const res = await controller.fork(alice, 's-1', { upToSeq: 4 });
    expect(res.id).toBe('s-forked');
    expect(forkExecute).toHaveBeenCalledWith({
      principal: alice,
      sessionId: 's-1',
      upToSeq: 4,
    });
  });

  it.each([0, -1, 1.5, '4', null, true])(
    'rejects invalid upToSeq %p with InputError',
    async badValue => {
      const { controller, forkExecute } = makeController();
      await expect(
        controller.fork(alice, 's-1', { upToSeq: badValue }),
      ).rejects.toBeInstanceOf(InputError);
      expect(forkExecute).not.toHaveBeenCalled();
    },
  );
});
