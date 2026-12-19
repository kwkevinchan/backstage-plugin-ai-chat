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
import {
  PollAsyncTaskWatches,
  type AsyncTaskStatusCheckResult,
} from './PollAsyncTaskWatches';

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
    this.rows.set(k, {
      ...input,
      ids: { ...input.ids },
      consecutiveFailures: 0,
    });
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
    dispatchedAt: string;
    checkedAt: string;
    nextCheckAt: string;
    ids?: Record<string, string>;
    consecutiveFailures?: number;
  }) {
    const row = this.rows.get(this.key(input.sessionId, input.taskId));
    if (row && row.dispatchedAt === input.dispatchedAt && !row.notifiedAt) {
      row.lastCheckedAt = input.checkedAt;
      row.nextCheckAt = input.nextCheckAt;
      if (input.ids !== undefined) {
        row.ids = { ...input.ids };
      }
      if (input.consecutiveFailures !== undefined) {
        row.consecutiveFailures = input.consecutiveFailures;
      }
    }
  }

  async claimNotification(input: {
    sessionId: string;
    taskId: string;
    dispatchedAt: string;
    status: AsyncTaskTerminalStatus;
    notifiedAt: string;
  }) {
    const row = this.rows.get(this.key(input.sessionId, input.taskId));
    if (!row || row.dispatchedAt !== input.dispatchedAt || row.notifiedAt) {
      return false;
    }
    row.terminalStatus = input.status;
    row.notifiedAt = input.notifiedAt;
    row.lastCheckedAt = input.notifiedAt;
    row.consecutiveFailures = 0;
    return true;
  }

  async delete(sessionId: string, taskId: string, dispatchedAt: string) {
    const k = this.key(sessionId, taskId);
    const row = this.rows.get(k);
    if (row && row.dispatchedAt === dispatchedAt) {
      this.rows.delete(k);
    }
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

  async deleteAll() {
    const count = this.rows.size;
    this.rows.clear();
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
  checkStatus?: (
    watch: AsyncTaskWatch,
  ) => Promise<AsyncTaskStatus | AsyncTaskStatusCheckResult | undefined>;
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
  const onTerminal = jest.fn(async (_watch: AsyncTaskWatch) => {});
  const onUnreported = jest.fn(async (_watch: AsyncTaskWatch) => {});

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
    onTerminal,
    onUnreported,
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
    onTerminal,
    onUnreported,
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
    expect(env.onTerminal).toHaveBeenCalledTimes(1);
    expect(env.onTerminal.mock.calls[0][0]).toMatchObject({
      sessionId: 's-1',
      taskId: 'wf-1',
    });
    expect(env.onUnreported).not.toHaveBeenCalled();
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
    expect(env.onUnreported).toHaveBeenCalledTimes(1);
    expect(env.onUnreported.mock.calls[0][0]).toMatchObject({
      taskId: 'wf-orphan',
    });
    expect(env.onTerminal).not.toHaveBeenCalled();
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
    expect(env.onUnreported).toHaveBeenCalledTimes(1);
    expect(env.onUnreported.mock.calls[0][0]).toMatchObject({
      taskId: 'wf-done',
    });
    expect(env.onTerminal).not.toHaveBeenCalled();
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

  it('fences stale poll results and orphan deletes when a task is re-dispatched mid-poll', async () => {
    let reDispatched = false;
    const env = makeEnv({
      now: '2026-06-01T00:01:00.000Z',
      items: [dispatchItem('wf-1')],
      checkStatus: async watch => {
        if (
          !reDispatched &&
          watch.dispatchedAt === '2026-06-01T00:00:00.000Z'
        ) {
          reDispatched = true;
          await env.watches.recordDispatch({
            sessionId: 's-1',
            taskId: 'wf-1',
            sourceId: 'temporal',
            ownerRef: 'user:default/alice',
            ids: { workflowId: 'wf-1', runId: 'r-new' },
            dispatchedAt: '2026-06-01T00:00:55.000Z',
            nextCheckAt: '2026-06-01T00:00:55.000Z',
          });
          // Stale poll observes terminal status for the old run.
          return 'completed';
        }
        return 'working';
      },
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-1',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-1', runId: 'r-old' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    const res = await env.useCase.execute();
    expect(res.notified).toBe(0);
    expect(env.signalPublish).not.toHaveBeenCalled();
    expect(env.notificationSend).not.toHaveBeenCalled();
    const row = env.watches.rows.get('s-1::wf-1');
    expect(row).toMatchObject({
      dispatchedAt: '2026-06-01T00:00:55.000Z',
      ids: { workflowId: 'wf-1', runId: 'r-new' },
      nextCheckAt: '2026-06-01T00:00:55.000Z',
    });
    expect(row?.notifiedAt).toBeUndefined();

    // Also ensure a stale orphan delete cannot remove a newly re-dispatched row.
    const orphanEnv = makeEnv({
      now: '2026-06-01T00:20:00.000Z',
      items: [],
      orphanGraceSeconds: 600,
      checkStatus: async watch => {
        if (watch.dispatchedAt === '2026-06-01T00:00:00.000Z') {
          await orphanEnv.watches.recordDispatch({
            sessionId: 's-1',
            taskId: 'wf-orphan-re',
            sourceId: 'temporal',
            ownerRef: 'user:default/alice',
            ids: { workflowId: 'wf-orphan-re', runId: 'r-fresh' },
            dispatchedAt: '2026-06-01T00:19:50.000Z',
            nextCheckAt: '2026-06-01T00:19:50.000Z',
          });
        }
        return 'completed';
      },
    });
    await orphanEnv.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-orphan-re',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-orphan-re', runId: 'r-stale' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });
    await orphanEnv.useCase.execute();
    expect(orphanEnv.watches.rows.get('s-1::wf-orphan-re')).toMatchObject({
      dispatchedAt: '2026-06-01T00:19:50.000Z',
      ids: { workflowId: 'wf-orphan-re', runId: 'r-fresh' },
    });
  });

  it('persists updated ids across non-terminal polls so multi-hop continue-as-new reaches terminal status', async () => {
    const seenRunIds: string[] = [];
    const env = makeEnv({
      now: '2026-06-01T00:00:30.000Z',
      items: [dispatchItem('wf-can')],
      checkStatus: async watch => {
        seenRunIds.push(watch.ids.runId);
        if (watch.ids.runId === 'run-1') {
          return {
            status: 'working',
            ids: { workflowId: 'wf-can', runId: 'run-2', namespace: 'default' },
          };
        }
        if (watch.ids.runId === 'run-2') {
          return {
            status: 'working',
            ids: { workflowId: 'wf-can', runId: 'run-3', namespace: 'default' },
          };
        }
        return {
          status: 'completed',
          ids: { workflowId: 'wf-can', runId: 'run-3', namespace: 'default' },
        };
      },
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-can',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-can', runId: 'run-1', namespace: 'default' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-can')?.ids.runId).toBe('run-2');
    expect(env.notificationSend).not.toHaveBeenCalled();

    env.setNow('2026-06-01T00:02:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-can')?.ids.runId).toBe('run-3');
    expect(env.notificationSend).not.toHaveBeenCalled();

    env.setNow('2026-06-01T00:05:00.000Z');
    const finalRes = await env.useCase.execute();
    expect(finalRes.notified).toBe(1);
    expect(seenRunIds).toEqual(['run-1', 'run-2', 'run-3']);
    expect(env.notificationSend).toHaveBeenCalledTimes(1);
  });

  it('reschedules failing watches with backoff so errors do not starve other due watches', async () => {
    const polled: string[] = [];
    const env = makeEnv({
      now: '2026-06-01T00:01:00.000Z',
      items: [dispatchItem('wf-ok')],
      checkStatus: async watch => {
        polled.push(watch.taskId);
        if (watch.taskId === 'wf-fail') {
          throw new Error('upstream timeout');
        }
        return 'completed';
      },
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-fail',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-fail', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-ok',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-ok', runId: 'r-2' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:01.000Z',
    });

    const firstTick = await env.useCase.execute();
    expect(firstTick).toEqual({ checked: 2, notified: 1 });
    expect(env.logger.warn).toHaveBeenCalledWith(
      'async task watchdog item failed',
      expect.objectContaining({ taskId: 'wf-fail', reason: 'Error' }),
    );
    const failedRow = env.watches.rows.get('s-1::wf-fail');
    expect(failedRow?.lastCheckedAt).toBe('2026-06-01T00:01:00.000Z');
    expect(failedRow?.consecutiveFailures).toBe(1);
    expect(failedRow?.nextCheckAt).toBe('2026-06-01T00:02:00.000Z');

    // Before backoff elapses, wf-fail is not retried.
    env.setNow('2026-06-01T00:01:30.000Z');
    const secondTick = await env.useCase.execute();
    expect(secondTick).toEqual({ checked: 0, notified: 0 });
    expect(polled).toEqual(['wf-fail', 'wf-ok']);

    // Once backoff elapses, wf-fail becomes due again and backs off further.
    env.setNow('2026-06-01T00:02:00.000Z');
    const thirdTick = await env.useCase.execute();
    expect(thirdTick).toEqual({ checked: 1, notified: 0 });
    expect(polled).toEqual(['wf-fail', 'wf-ok', 'wf-fail']);
    expect(env.watches.rows.get('s-1::wf-fail')?.consecutiveFailures).toBe(2);
    expect(env.watches.rows.get('s-1::wf-fail')?.nextCheckAt).toBe(
      '2026-06-01T00:04:00.000Z',
    );
  });

  it('backs off exponentially by consecutive failure count up to maxBackoffSeconds and resets to zero on success', async () => {
    const outcomes: Array<'throw' | undefined | AsyncTaskStatus> = [
      'throw',
      undefined,
      undefined,
      'throw',
      'working',
      undefined,
    ];
    let step = 0;
    const env = makeEnv({
      now: '2026-06-01T00:00:00.000Z',
      items: [dispatchItem('wf-flaky')],
      checkStatus: async () => {
        const next = outcomes[step++];
        if (next === 'throw') throw new Error('network error');
        return next;
      },
    });
    await env.watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-flaky',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-flaky', runId: 'r-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    // Failure 1 (throw): 30 * 2^1 = 60s -> 00:01:00
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 1,
      nextCheckAt: '2026-06-01T00:01:00.000Z',
    });

    // Failure 2 (undefined): 30 * 2^2 = 120s -> 00:03:00
    env.setNow('2026-06-01T00:01:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 2,
      nextCheckAt: '2026-06-01T00:03:00.000Z',
    });

    // Failure 3 (undefined): 30 * 2^3 = 240s -> 00:07:00
    env.setNow('2026-06-01T00:03:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 3,
      nextCheckAt: '2026-06-01T00:07:00.000Z',
    });

    // Failure 4 (throw): capped at maxBackoffSeconds (300s) -> 00:12:00
    env.setNow('2026-06-01T00:07:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 4,
      nextCheckAt: '2026-06-01T00:12:00.000Z',
    });

    // Successful non-terminal poll resets consecutiveFailures to 0.
    env.setNow('2026-06-01T00:12:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 0,
      nextCheckAt: '2026-06-01T00:17:00.000Z',
    });

    // Next failure starts back at consecutiveFailures = 1 (60s -> 00:18:00).
    env.setNow('2026-06-01T00:17:00.000Z');
    await env.useCase.execute();
    expect(env.watches.rows.get('s-1::wf-flaky')).toMatchObject({
      consecutiveFailures: 1,
      nextCheckAt: '2026-06-01T00:18:00.000Z',
    });
  });
});
