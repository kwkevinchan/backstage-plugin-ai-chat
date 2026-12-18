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
  type AsyncTaskStatus,
  type AsyncTaskTerminalStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Item } from '@kwkevinchan/ai-chat-harness';
import { encodeAsyncTaskNote } from '../asyncTaskNotes';
import type {
  AsyncTaskWatch,
  AsyncTaskWatchRepository,
  AuditEvent,
} from '../ports';
import { PollAsyncTaskWatches } from './PollAsyncTaskWatches';

class InMemoryWatchRepo implements AsyncTaskWatchRepository {
  rows = new Map<string, AsyncTaskWatch>();

  private key(sessionId: string, taskId: string) {
    return `${sessionId}::${taskId}`;
  }

  async recordDispatch(input: {
    sessionId: string;
    taskId: string;
    sourceId: string;
    ownerRef: string;
    ids: Record<string, string>;
    dispatchedAt: string;
    nextCheckAt: string;
  }) {
    const k = this.key(input.sessionId, input.taskId);
    if (!this.rows.has(k)) {
      this.rows.set(k, { ...input, ids: { ...input.ids } });
    }
  }

  async listDue(input: { now: string; limit: number }) {
    return [...this.rows.values()]
      .filter(r => !r.notifiedAt && r.nextCheckAt <= input.now)
      .sort((a, b) => a.nextCheckAt.localeCompare(b.nextCheckAt))
      .slice(0, input.limit)
      .map(r => ({ ...r, ids: { ...r.ids } }));
  }

  async scheduleNextCheck(input: {
    sessionId: string;
    taskId: string;
    checkedAt: string;
    nextCheckAt: string;
  }) {
    const row = this.rows.get(this.key(input.sessionId, input.taskId));
    if (row && !row.notifiedAt) {
      row.lastCheckedAt = input.checkedAt;
      row.nextCheckAt = input.nextCheckAt;
    }
  }

  async claimNotification(input: {
    sessionId: string;
    taskId: string;
    status: AsyncTaskTerminalStatus;
    notifiedAt: string;
  }) {
    const row = this.rows.get(this.key(input.sessionId, input.taskId));
    if (!row || row.notifiedAt) return false;
    row.terminalStatus = input.status;
    row.notifiedAt = input.notifiedAt;
    row.lastCheckedAt = input.notifiedAt;
    return true;
  }

  async delete(sessionId: string, taskId: string) {
    this.rows.delete(this.key(sessionId, taskId));
  }

  async deleteExpired(cutoffIso: string) {
    let count = 0;
    for (const [k, row] of this.rows.entries()) {
      if (!row.notifiedAt && row.dispatchedAt < cutoffIso) {
        this.rows.delete(k);
        count += 1;
      }
    }
    return count;
  }
}

function dispatchItem(
  taskId: string,
  status: AsyncTaskStatus = 'working',
): Item {
  const snapshot: AsyncTaskSnapshot = {
    version: ASYNC_TASK_CONTRACT_VERSION,
    kind: ASYNC_TASK_KIND,
    sourceId: 'temporal',
    sessionId: 's-1',
    taskId,
    status,
    ids: { workflowId: taskId, runId: 'r-1', namespace: 'default' },
  };
  return {
    sessionId: 's-1',
    seq: 1,
    createdAt: '2026-06-01T00:00:00.000Z',
    runId: 'run-1',
    kind: 'tool_result',
    callId: 'c-1',
    status: 'ok',
    output: snapshot,
  };
}

function makeEnv(opts?: {
  now?: string;
  items?: Item[];
  checkStatus?: (watch: AsyncTaskWatch) => Promise<AsyncTaskStatus | undefined>;
  sessionTitle?: string;
  orphanGraceSeconds?: number;
}) {
  let current = new Date(opts?.now ?? '2026-06-01T00:00:30.000Z');
  const watches = new InMemoryWatchRepo();
  const signalPublish = jest.fn(async () => {});
  const notificationSend = jest.fn(async () => {});
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const auditEvents: AuditEvent[] = [];
  const sessionItems = opts?.items ?? [];

  const useCase = new PollAsyncTaskWatches({
    watches,
    items: { read: jest.fn(async () => sessionItems) },
    sessions: {
      get: jest.fn(async (id: string) => ({
        id,
        ownerRef: 'user:default/alice',
        agentId: 'default',
        title: opts?.sessionTitle ?? 'Release check',
        enabledToolsets: ['temporal'],
        pinned: false,
        autoApproveTasks: false,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      })),
    },
    checkStatus: opts?.checkStatus ?? (async () => 'completed'),
    notifier: { notifyAsyncTask: signalPublish },
    asyncTaskNotifier: { notifyAsyncTask: notificationSend },
    audit: {
      begin: jest.fn(async event => {
        auditEvents.push(event);
        return { success: async () => {}, fail: async () => {} };
      }),
    },
    clock: { now: () => current },
    logger,
    linkPath: '/ai-chat',
    settings: {
      intervalSeconds: 30,
      orphanGraceSeconds: opts?.orphanGraceSeconds ?? 600,
    },
  });

  return {
    useCase,
    watches,
    signalPublish,
    notificationSend,
    logger,
    auditEvents,
    setNow: (iso: string) => {
      current = new Date(iso);
    },
  };
}

describe('PollAsyncTaskWatches', () => {
  it('notifies only once when two watchdogs poll the same completed task concurrently', async () => {
    const env = makeEnv({ items: [dispatchItem('wf-1')] });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-1',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-1', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    const [a, b] = await Promise.all([
      env.useCase.execute(),
      env.useCase.execute(),
    ]);
    expect(a.notified + b.notified).toBe(1);
    expect(env.signalPublish).toHaveBeenCalledTimes(1);
    expect(env.signalPublish).toHaveBeenCalledWith({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      taskId: 'wf-1',
      status: 'completed',
    });
    expect(env.notificationSend).toHaveBeenCalledTimes(1);
    expect(env.auditEvents).toEqual([
      {
        eventId: 'async-task-terminal',
        actorRef: 'service:ai-chat',
        onBehalfOf: 'user:default/alice',
        sessionId: 's-1',
        taskId: 'wf-1',
        sourceId: 'temporal',
        status: 'completed',
      },
    ]);
  });

  it('does not notify for an orphan watch row and deletes it after the grace period', async () => {
    const env = makeEnv({
      now: '2026-06-01T00:02:00.000Z',
      items: [], // Task never reached ItemLog
      orphanGraceSeconds: 600,
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-orphan',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-orphan', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    // Within grace period: kept, not notified.
    await env.useCase.execute();
    expect(env.signalPublish).not.toHaveBeenCalled();
    expect(env.notificationSend).not.toHaveBeenCalled();
    expect(env.watches.rows.size).toBe(1);

    // Past grace period: deleted, still not notified.
    env.setNow('2026-06-01T00:11:00.000Z');
    await env.useCase.execute();
    expect(env.signalPublish).not.toHaveBeenCalled();
    expect(env.notificationSend).not.toHaveBeenCalled();
    expect(env.watches.rows.size).toBe(0);
  });

  it('marks handled silently when ItemLog already has a terminal note', async () => {
    const noteItem: Item = {
      sessionId: 's-1',
      seq: 2,
      createdAt: '2026-06-01T00:00:20.000Z',
      runId: 'run-2',
      kind: 'note',
      text: encodeAsyncTaskNote({
        v: 1,
        sourceId: 'temporal',
        taskId: 'wf-done',
        status: 'completed',
        at: '2026-06-01T00:00:20.000Z',
      }),
    };
    const env = makeEnv({ items: [dispatchItem('wf-done'), noteItem] });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-done',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-done', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    const res = await env.useCase.execute();
    expect(res.notified).toBe(0);
    expect(env.signalPublish).not.toHaveBeenCalled();
    expect(env.notificationSend).not.toHaveBeenCalled();
    expect(env.auditEvents).toHaveLength(0);
    expect(env.watches.rows.get('s-1::wf-done')?.notifiedAt).toBeDefined();
  });

  it('ignores non-terminal statuses including input-required and unknown', async () => {
    for (const status of [
      'submitted',
      'working',
      'input-required',
      'unknown',
    ] as const) {
      const env = makeEnv({
        items: [dispatchItem('wf-wait')],
        checkStatus: async () => status,
      });
      await env.watches.recordDispatch({
        sessionId: 's-1',
        taskId: 'wf-wait',
        sourceId: 'temporal',
        ownerRef: 'user:default/alice',
        ids: { workflowId: 'wf-wait', runId: 'r-1' },
        dispatchedAt: '2026-06-01T00:00:00.000Z',
        nextCheckAt: '2026-06-01T00:00:00.000Z',
      });
      await env.useCase.execute();
      expect(env.signalPublish).not.toHaveBeenCalled();
      expect(env.notificationSend).not.toHaveBeenCalled();
    }
  });

  it('never leaks workflow content into watches, Signals, Notifications, audit, or logger', async () => {
    const canary = 'SECRET_CANARY_PAYLOAD_99412';
    const rawSnapshot: AsyncTaskSnapshot = {
      version: ASYNC_TASK_CONTRACT_VERSION,
      kind: ASYNC_TASK_KIND,
      sourceId: 'temporal',
      sessionId: 's-1',
      taskId: 'wf-secret',
      status: 'failed',
      summary: `summary ${canary}`,
      error: `error ${canary}`,
      awaited: `awaited ${canary}`,
      artifacts: [{ name: 'log', description: `artifact ${canary}` }],
    };
    const env = makeEnv({
      items: [dispatchItem('wf-secret')],
      sessionTitle: 'Public session title',
      checkStatus: async () => rawSnapshot.status,
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-secret',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-secret', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    await env.useCase.execute();

    const dumped = JSON.stringify({
      rows: [...env.watches.rows.values()],
      signals: env.signalPublish.mock.calls,
      notifications: env.notificationSend.mock.calls,
      audit: env.auditEvents,
      logs: [
        env.logger.debug.mock.calls,
        env.logger.info.mock.calls,
        env.logger.warn.mock.calls,
        env.logger.error.mock.calls,
      ],
    });
    expect(dumped).not.toContain(canary);
    expect(env.notificationSend).toHaveBeenCalledWith({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      sessionTitle: 'Public session title',
      status: 'failed',
      link: '/ai-chat/s-1',
    });
  });
});
