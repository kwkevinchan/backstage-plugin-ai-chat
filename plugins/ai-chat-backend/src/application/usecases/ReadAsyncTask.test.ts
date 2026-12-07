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
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import { OwnerOrShareAccessControl } from '../OwnerOrShareAccessControl';
import {
  AsyncTaskNotFound,
  AsyncTaskPollLimited,
  NotSessionOwner,
  type Principal,
  type Session,
} from '../../domain';
import { ReadAsyncTask } from './ReadAsyncTask';

const jane: Principal = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
  credentials: { token: 'jane-token' } as Principal['credentials'],
};
const mallory: Principal = {
  ...jane,
  userRef: 'user:default/mallory',
  ownershipRefs: ['user:default/mallory'],
};

const session: Session = {
  id: 's1',
  ownerRef: jane.userRef,
  agentId: 'default',
  enabledToolsets: ['demo'],
  pinned: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const snapshot: AsyncTaskSnapshot = {
  version: ASYNC_TASK_CONTRACT_VERSION,
  kind: ASYNC_TASK_KIND,
  sourceId: 'demo',
  sessionId: 's1',
  taskId: 'wf-1',
  status: 'working',
  summary: 'Looking',
};

function reader(
  options: {
    items?: Item[];
    refresh?: () => Promise<AsyncTaskSnapshot | undefined>;
    take?: () => boolean;
  } = {},
) {
  const items = {
    read: async () => options.items ?? [],
  } as unknown as ItemLog;
  let refreshed = 0;
  const useCase = new ReadAsyncTask({
    sessions: { get: async () => session } as never,
    shares: { listBySession: async () => [] } as never,
    access: new OwnerOrShareAccessControl(),
    items,
    refresher: options.refresh
      ? {
          refresh: async () => {
            refreshed += 1;
            return options.refresh!();
          },
        }
      : {
          refresh: async () => {
            refreshed += 1;
            return {
              ...snapshot,
              status: 'completed',
              summary: 'The investigation finished.',
            };
          },
        },
    limiter: { take: () => options.take?.() ?? true },
  });
  return {
    useCase,
    refreshed: () => refreshed,
  };
}

const stored: Item[] = [
  {
    kind: 'tool_result',
    callId: 'c1',
    status: 'ok',
    output: snapshot,
    sessionId: 's1',
    seq: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

describe('ReadAsyncTask', () => {
  it('refuses another user and a task the session did not dispatch', async () => {
    const { useCase } = reader({ items: stored });
    await expect(
      useCase.execute({ principal: mallory, sessionId: 's1', taskId: 'wf-1' }),
    ).rejects.toBeInstanceOf(NotSessionOwner);
    await expect(
      useCase.execute({ principal: jane, sessionId: 's1', taskId: 'missing' }),
    ).rejects.toBeInstanceOf(AsyncTaskNotFound);
  });

  it('returns the stored snapshot when the status source fails', async () => {
    const { useCase } = reader({
      items: stored,
      refresh: async () => {
        throw new Error('status down');
      },
    });
    await expect(
      useCase.execute({ principal: jane, sessionId: 's1', taskId: 'wf-1' }),
    ).resolves.toMatchObject({ status: 'working', summary: 'Looking' });
  });

  it('refuses a caller who polled too often', async () => {
    const { useCase } = reader({ items: stored, take: () => false });
    await expect(
      useCase.execute({ principal: jane, sessionId: 's1', taskId: 'wf-1' }),
    ).rejects.toBeInstanceOf(AsyncTaskPollLimited);
  });

  it('does not ask again when the stored task is finished', async () => {
    const base = stored[0];
    if (base.kind !== 'tool_result') throw new Error('fixture');
    const done: Item[] = [
      {
        ...base,
        output: { ...snapshot, status: 'completed', summary: 'Done' },
      },
    ];
    const { useCase, refreshed } = reader({ items: done });
    await expect(
      useCase.execute({ principal: jane, sessionId: 's1', taskId: 'wf-1' }),
    ).resolves.toMatchObject({ status: 'completed', summary: 'Done' });
    expect(refreshed()).toBe(0);
  });
});
