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
import type { Clock, Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import { encodeAsyncTaskNote } from './asyncTaskNotes';
import type { AccessControl } from '../ports';
import {
  allowsSessionRead,
  AsyncTaskNotFound,
  AsyncTaskPollLimited,
  isSessionOwner,
  NotSessionOwner,
  type Principal,
  type Session,
  type Share,
} from '../../domain';
import { ReadAsyncTask } from './ReadAsyncTask';

const ownerOrShareAccess: AccessControl = {
  canReadSession: async ({ session: target, principal, shares }) =>
    allowsSessionRead(target, principal, shares),
  canCancelRun: async ({ session: target, principal }) =>
    isSessionOwner(target, principal.userRef),
  usableToolsets: async ({ toolsetIds }) => [...toolsetIds],
};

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
  autoApproveTasks: false,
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
    shares?: Share[];
    now?: string;
    refresh?: (args: {
      signal: AbortSignal;
    }) => Promise<AsyncTaskSnapshot | undefined>;
    take?: () => boolean;
    refreshTimeoutMs?: (sourceId: string) => number | undefined;
  } = {},
) {
  const items = {
    read: async () => options.items ?? [],
  } as unknown as ItemLog;
  const clock: Clock = {
    now: () => new Date(options.now ?? '2026-01-01T00:10:00.000Z'),
  };
  let refreshed = 0;
  const useCase = new ReadAsyncTask({
    sessions: { get: async () => session } as never,
    shares: { listBySession: async () => options.shares ?? [] } as never,
    access: ownerOrShareAccess,
    items,
    clock,
    refresher: options.refresh
      ? {
          refresh: async args => {
            refreshed += 1;
            return options.refresh!({ signal: args.signal });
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
    refreshTimeoutMs: options.refreshTimeoutMs,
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

  it('respects share bounds and skips live refresh on bounded or expired shares', async () => {
    const noteAfterOutputBound: Item = {
      kind: 'note',
      text: encodeAsyncTaskNote({
        v: 1,
        sourceId: 'demo',
        taskId: 'wf-1',
        status: 'completed',
        summary: 'Secret later summary',
        at: '2026-01-01T00:05:00.000Z',
      }),
      sessionId: 's1',
      seq: 5,
      createdAt: '2026-01-01T00:05:00.000Z',
    };
    const laterTask: Item = {
      kind: 'tool_result',
      callId: 'c2',
      status: 'ok',
      output: { ...snapshot, taskId: 'wf-later' },
      sessionId: 's1',
      seq: 6,
      createdAt: '2026-01-01T00:06:00.000Z',
    };
    const shareBase: Share = {
      id: 'sh-1',
      sessionId: 's1',
      subjectRef: mallory.userRef,
      createdBy: jane.userRef,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const bounded = reader({
      items: [...stored, noteAfterOutputBound, laterTask],
      shares: [{ ...shareBase, upToSeq: 5, outputsUpToSeq: 3 }],
    });
    await expect(
      bounded.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-later',
      }),
    ).rejects.toBeInstanceOf(AsyncTaskNotFound);
    await expect(
      bounded.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-1',
      }),
    ).resolves.toMatchObject({ status: 'working', summary: 'Looking' });
    expect(bounded.refreshed()).toBe(0);

    const redactedOutput = reader({
      items: stored,
      shares: [{ ...shareBase, outputsUpToSeq: 2 }],
    });
    await expect(
      redactedOutput.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-1',
      }),
    ).rejects.toBeInstanceOf(AsyncTaskNotFound);
    expect(redactedOutput.refreshed()).toBe(0);

    const expired = reader({
      items: [...stored, laterTask],
      shares: [{ ...shareBase, expiresAt: '2026-01-01T00:02:00.000Z' }],
      now: '2026-01-01T00:10:00.000Z',
    });
    await expect(
      expired.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-later',
      }),
    ).rejects.toBeInstanceOf(AsyncTaskNotFound);
    await expect(
      expired.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-1',
      }),
    ).resolves.toMatchObject({ status: 'working', summary: 'Looking' });
    expect(expired.refreshed()).toBe(0);

    const live = reader({
      items: stored,
      shares: [shareBase],
    });
    await expect(
      live.useCase.execute({
        principal: mallory,
        sessionId: 's1',
        taskId: 'wf-1',
      }),
    ).resolves.toMatchObject({
      status: 'completed',
      summary: 'The investigation finished.',
    });
    expect(live.refreshed()).toBe(1);
  });

  it('aborts a slow status refresh according to configured refresh.timeoutMs for the source', async () => {
    const requestedSources: string[] = [];
    let aborted = false;
    const { useCase } = reader({
      items: stored,
      refreshTimeoutMs: sourceId => {
        requestedSources.push(sourceId);
        return 40;
      },
      refresh: ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(signal.reason);
          });
        }),
    });

    const started = Date.now();
    await expect(
      useCase.execute({ principal: jane, sessionId: 's1', taskId: 'wf-1' }),
    ).resolves.toMatchObject({ status: 'working', summary: 'Looking' });
    const elapsed = Date.now() - started;

    expect(requestedSources).toEqual(['demo']);
    expect(aborted).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
