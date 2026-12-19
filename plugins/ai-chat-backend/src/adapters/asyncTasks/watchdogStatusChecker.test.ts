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
  type AsyncTaskTerminalStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  CallContext,
  Clock,
  Item,
  ItemLog,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
} from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskSourceConfig } from '../../asyncTasksConfig';
import type {
  AsyncTaskWatch,
  AsyncTaskWatchRepository,
  AuditEvent,
  AuditLog,
} from '../../application/ports';
import type { Principal } from '../../domain';
import { PollAsyncTaskWatches } from '../../application/usecases/PollAsyncTaskWatches';
import { dispatchAuth } from '../tokenExchange/context';
import { AsyncTaskToolGateway } from './AsyncTaskToolGateway';
import {
  createServiceActionsListCache,
  createWatchdogStatusChecker,
} from './watchdogStatusChecker';

function makeSource(): AsyncTaskSourceConfig {
  return {
    id: 'temporal',
    dispatchActions: ['temporal:start'],
    statusAction: 'temporal:get',
    envelopeKey: '/args/aiChat',
    grantKey: '/args/aiChatGrant',
    startOutput: {
      taskId: '/workflowId',
      detailUrl: '/workflowUrl',
      ids: {
        workflowId: '/workflowId',
        runId: '/runId',
        namespace: '/namespace',
      },
    },
    statusInput: {
      workflowId: '/ids/workflowId',
      runId: '/ids/runId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/failure',
      continuedAsNewRunId: '/continuedAsNewRunId',
      awaited: '/awaited',
      inputRequired: '/inputRequired',
      artifacts: '/artifacts',
    },
    statusMap: {
      Running: 'working',
      ContinuedAsNew: 'working',
      Completed: 'completed',
      Failed: 'failed',
      Canceled: 'canceled',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: 300,
      taskIdPath: '/workflowId',
    },
    refresh: {
      maxTasksPerRun: 8,
      maxSummaryChars: 500,
      minIntervalSeconds: 30,
      timeoutMs: 1500,
    },
    polling: { maxPerMinute: 60 },
  };
}

function makeLogger() {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

function makeAudit(events: AuditEvent[] = []): AuditLog {
  return {
    async begin(event) {
      events.push(event);
      return {
        success: async () => undefined,
        fail: async () => undefined,
      };
    },
  };
}

function makeItems(list: Item[] = []): ItemLog {
  return {
    append: jest.fn(async () => ({ seq: 1 } as unknown as Item)),
    read: jest.fn(async () => list),
    list: jest.fn(async () => list),
  } as unknown as ItemLog;
}

const clock: Clock = {
  now: () => new Date('2026-06-01T00:00:00.000Z'),
};

describe('createServiceActionsListCache', () => {
  it('shares a single actions.list call per tick for active service credentials only', async () => {
    const rawList = jest.fn(async (_options: { credentials: unknown }) => ({
      actions: [{ id: 'temporal:get' }],
    }));
    const rawInvoke = jest.fn(async () => ({ output: { ok: true } }));
    const cache = createServiceActionsListCache({
      list: rawList,
      invoke: rawInvoke,
    });

    const serviceCreds = { $$type: 'service', principal: 'plugin:ai-chat' };
    const userCreds = { $$type: 'user', principal: 'user:default/alice' };

    cache.setActiveCredentials(serviceCreds);
    await Promise.all([
      cache.actions.list({ credentials: serviceCreds }),
      cache.actions.list({ credentials: serviceCreds }),
    ]);
    await cache.actions.list({ credentials: serviceCreds });
    expect(rawList).toHaveBeenCalledTimes(1);

    // User credentials bypass the cache and never populate it.
    await cache.actions.list({ credentials: userCreds });
    await cache.actions.list({ credentials: userCreds });
    expect(rawList).toHaveBeenCalledTimes(3);

    // Other methods are forwarded cleanly.
    await cache.actions.invoke();
    expect(rawInvoke).toHaveBeenCalledTimes(1);

    // Clearing starts a fresh tick cache.
    cache.clear();
    const nextServiceCreds = { $$type: 'service', principal: 'plugin:ai-chat' };
    cache.setActiveCredentials(nextServiceCreds);
    await cache.actions.list({ credentials: nextServiceCreds });
    await cache.actions.list({ credentials: nextServiceCreds });
    expect(rawList).toHaveBeenCalledTimes(4);
  });
});

describe('createWatchdogStatusChecker', () => {
  it('builds owner+service principal and strips canary content before PollAsyncTaskWatches notifies', async () => {
    const canary = 'CANARY-SECRET-PAYLOAD-98765';
    const serviceCreds = { $$type: 'service', principal: 'plugin:ai-chat' };
    const seenContexts: CallContext[] = [];
    const logger = makeLogger();
    const auditEvents: AuditEvent[] = [];

    const statusDescriptor: ToolDescriptor = {
      id: 'temporal:get',
      description: 'Read workflow status',
      inputSchema: { type: 'object' },
      schemaHash: 's',
      readOnly: true,
    };

    const inner: ToolGateway = {
      list: jest.fn(async () => [statusDescriptor]),
      validate: async () => ({ valid: true }),
      execute: jest.fn(async (_call, ctx) => {
        seenContexts.push(ctx);
        return {
          status: 'ok' as const,
          output: {
            status: 'Failed',
            summary: `summary ${canary}`,
            failure: `error ${canary}`,
            awaited: { kind: 'approval', prompt: `awaited ${canary}` },
            artifacts: [
              {
                label: `artifact ${canary}`,
                description: `desc ${canary}`,
                url: 'https://example.test/a',
              },
            ],
          },
        };
      }),
    };

    const dispatchItem: Item = {
      id: 'i-1',
      sessionId: 's-1',
      runId: 'r-1',
      seq: 1,
      createdAt: '2026-06-01T00:00:00.000Z',
      kind: 'tool_result',
      callId: 'c-1',
      status: 'ok',
      output: {
        version: ASYNC_TASK_CONTRACT_VERSION,
        kind: ASYNC_TASK_KIND,
        sourceId: 'temporal',
        sessionId: 's-1',
        taskId: 'wf-secret',
        status: 'working',
        ids: { workflowId: 'wf-secret', runId: 'run-1' },
        createdAt: '2026-06-01T00:00:00.000Z',
      },
    } as unknown as Item;

    const gateway = new AsyncTaskToolGateway({
      inner,
      sources: [makeSource()],
      items: makeItems([dispatchItem]),
      audit: makeAudit(auditEvents),
      clock,
      logger,
      policy: async () => ({}),
    });

    const checker = createWatchdogStatusChecker({
      getOwnServiceCredentials: jest.fn(async () => serviceCreds),
      refresh: args => gateway.refresh(args),
    });

    const rows = new Map<string, AsyncTaskWatch>();
    const claimed = new Set<string>();
    const watches: AsyncTaskWatchRepository = {
      async recordDispatch(input) {
        rows.set(`${input.sessionId}:${input.taskId}`, { ...input });
      },
      async listDue() {
        return [...rows.values()];
      },
      async scheduleNextCheck() {
        return;
      },
      async claimNotification(input) {
        const key = `${input.sessionId}:${input.taskId}`;
        if (claimed.has(key)) return false;
        claimed.add(key);
        return true;
      },
      async delete(sessionId, taskId) {
        rows.delete(`${sessionId}:${taskId}`);
      },
      async deleteExpired() {
        return 0;
      },
      async deleteAll() {
        const size = rows.size;
        rows.clear();
        return size;
      },
    };

    await watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-secret',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-secret', runId: 'run-1' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    const signalPublish = jest.fn(async () => undefined);
    const notificationSend = jest.fn(async () => undefined);

    const poll = new PollAsyncTaskWatches({
      watches,
      items: makeItems([dispatchItem]),
      sessions: {
        get: async () =>
          ({
            id: 's-1',
            ownerRef: 'user:default/alice',
            title: 'Public session title',
          } as never),
      } as never,
      notifier: {
        notify: async () => undefined,
        notifyAsyncTask: signalPublish,
      } as never,
      asyncTaskNotifier: { notifyAsyncTask: notificationSend },
      audit: makeAudit(auditEvents),
      clock,
      logger,
      beginTick: checker.beginTick,
      checkStatus: checker.checkStatus,
    });

    const result = await poll.execute();
    expect(result.notified).toBe(1);
    expect(seenContexts).toHaveLength(1);
    expect(seenContexts[0].principal as Principal).toEqual({
      userRef: 'user:default/alice',
      ownershipRefs: ['user:default/alice'],
      credentials: serviceCreds,
    });
    expect(notificationSend).toHaveBeenCalledWith({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      sessionTitle: 'Public session title',
      status: 'failed' as AsyncTaskTerminalStatus,
      link: '/ai-chat/s-1',
    });

    const dumped = JSON.stringify({
      rows: [...rows.values()],
      signals: signalPublish.mock.calls,
      notifications: notificationSend.mock.calls,
      audit: auditEvents,
      logs: [
        logger.debug.mock.calls,
        logger.info.mock.calls,
        logger.warn.mock.calls,
        logger.error.mock.calls,
      ],
    });
    expect(dumped).not.toContain(canary);
  });

  it('persists new runId across 2+ continue-as-new hops until terminal while stripping payload content', async () => {
    const canary = 'CANARY-CONTINUE-AS-NEW-44110';
    const serviceCreds = { $$type: 'service', principal: 'plugin:ai-chat' };
    const queriedRunIds: string[] = [];
    const logger = makeLogger();
    const auditEvents: AuditEvent[] = [];

    const statusDescriptor: ToolDescriptor = {
      id: 'temporal:get',
      description: 'Read workflow status',
      inputSchema: { type: 'object' },
      schemaHash: 's',
      readOnly: true,
    };

    const inner: ToolGateway = {
      list: jest.fn(async () => [statusDescriptor]),
      validate: async () => ({ valid: true }),
      execute: jest.fn(async (call): Promise<ToolOutput> => {
        const runId = (call.input as { runId?: string }).runId ?? '';
        queriedRunIds.push(runId);
        if (runId === 'run-1') {
          return {
            status: 'ok' as const,
            output: {
              status: 'ContinuedAsNew',
              continuedAsNewRunId: 'run-2',
              summary: `hop1 ${canary}`,
            },
          };
        }
        if (runId === 'run-2') {
          return {
            status: 'ok' as const,
            output: {
              status: 'ContinuedAsNew',
              continuedAsNewRunId: 'run-3',
              summary: `hop2 ${canary}`,
            },
          };
        }
        return {
          status: 'ok' as const,
          output: {
            status: 'Completed',
            summary: `done ${canary}`,
            failure: `err ${canary}`,
          },
        };
      }),
    };

    const dispatchItem: Item = {
      id: 'i-1',
      sessionId: 's-1',
      runId: 'r-1',
      seq: 1,
      createdAt: '2026-06-01T00:00:00.000Z',
      kind: 'tool_result',
      callId: 'c-1',
      status: 'ok',
      output: {
        version: ASYNC_TASK_CONTRACT_VERSION,
        kind: ASYNC_TASK_KIND,
        sourceId: 'temporal',
        sessionId: 's-1',
        taskId: 'wf-can',
        status: 'working',
        ids: { workflowId: 'wf-can', runId: 'run-1', namespace: 'default' },
        createdAt: '2026-06-01T00:00:00.000Z',
      },
    } as unknown as Item;

    let now = new Date('2026-06-01T00:00:30.000Z');
    const tickClock: Clock = { now: () => now };

    const gateway = new AsyncTaskToolGateway({
      inner,
      sources: [makeSource()],
      items: makeItems([dispatchItem]),
      audit: makeAudit(auditEvents),
      clock: tickClock,
      logger,
      policy: async () => ({}),
    });

    const checker = createWatchdogStatusChecker({
      getOwnServiceCredentials: jest.fn(async () => serviceCreds),
      refresh: args => gateway.refresh(args),
    });

    const rows = new Map<string, AsyncTaskWatch>();
    const watches: AsyncTaskWatchRepository = {
      async recordDispatch(input) {
        rows.set(`${input.sessionId}:${input.taskId}`, {
          ...input,
          ids: { ...input.ids },
        });
      },
      async listDue({ now: nowIso, limit }) {
        return [...rows.values()]
          .filter(r => !r.notifiedAt && r.nextCheckAt <= nowIso)
          .slice(0, limit)
          .map(r => ({ ...r, ids: { ...r.ids } }));
      },
      async scheduleNextCheck(input) {
        const row = rows.get(`${input.sessionId}:${input.taskId}`);
        if (row && row.dispatchedAt === input.dispatchedAt && !row.notifiedAt) {
          row.lastCheckedAt = input.checkedAt;
          row.nextCheckAt = input.nextCheckAt;
          if (input.ids !== undefined) {
            row.ids = { ...input.ids };
          }
        }
      },
      async claimNotification(input) {
        const row = rows.get(`${input.sessionId}:${input.taskId}`);
        if (!row || row.dispatchedAt !== input.dispatchedAt || row.notifiedAt) {
          return false;
        }
        row.terminalStatus = input.status;
        row.notifiedAt = input.notifiedAt;
        return true;
      },
      async delete(sessionId, taskId, dispatchedAt) {
        const key = `${sessionId}:${taskId}`;
        const row = rows.get(key);
        if (row && row.dispatchedAt === dispatchedAt) {
          rows.delete(key);
        }
      },
      async deleteExpired() {
        return 0;
      },
      async deleteAll() {
        const size = rows.size;
        rows.clear();
        return size;
      },
    };

    await watches.recordDispatch({
      sessionId: 's-1',
      taskId: 'wf-can',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-can', runId: 'run-1', namespace: 'default' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });

    const signalPublish = jest.fn(async () => undefined);
    const notificationSend = jest.fn(async () => undefined);

    const poll = new PollAsyncTaskWatches({
      watches,
      items: makeItems([dispatchItem]),
      sessions: {
        get: async () =>
          ({
            id: 's-1',
            ownerRef: 'user:default/alice',
            title: 'Multi-hop workflow',
          } as never),
      } as never,
      notifier: {
        notify: async () => undefined,
        notifyAsyncTask: signalPublish,
      } as never,
      asyncTaskNotifier: { notifyAsyncTask: notificationSend },
      audit: makeAudit(auditEvents),
      clock: tickClock,
      logger,
      beginTick: checker.beginTick,
      checkStatus: checker.checkStatus,
    });

    // Tick 1: gateway follows run-1 -> run-2 (1 hop), observes continuedAsNewRunId=run-3,
    // persists run-3 into the watch row without notifying yet.
    const tick1 = await poll.execute();
    expect(tick1).toEqual({ checked: 1, notified: 0 });
    expect(rows.get('s-1:wf-can')?.ids.runId).toBe('run-3');
    expect(notificationSend).not.toHaveBeenCalled();

    // Tick 2: polls run-3 directly and observes Completed.
    now = new Date('2026-06-01T00:02:00.000Z');
    const tick2 = await poll.execute();
    expect(tick2).toEqual({ checked: 1, notified: 1 });
    expect(queriedRunIds).toEqual(['run-1', 'run-2', 'run-3']);
    expect(notificationSend).toHaveBeenCalledTimes(1);
    expect(signalPublish).toHaveBeenCalledWith({
      ownerRef: 'user:default/alice',
      sessionId: 's-1',
      taskId: 'wf-can',
      status: 'completed',
    });

    const dumped = JSON.stringify({
      rows: [...rows.values()],
      signals: signalPublish.mock.calls,
      notifications: notificationSend.mock.calls,
      audit: auditEvents,
      logs: [
        logger.debug.mock.calls,
        logger.info.mock.calls,
        logger.warn.mock.calls,
        logger.error.mock.calls,
      ],
    });
    expect(dumped).not.toContain(canary);
  });
});

describe('AsyncTaskToolGateway watch dispatch recording', () => {
  const ctx: CallContext = {
    sessionId: 's-1',
    runId: 'r-1',
    principal: {
      userRef: 'user:default/alice',
      ownershipRefs: ['user:default/alice'],
      credentials: { token: 'test-token' },
    } as Principal,
  };

  function makeGateway(recordDispatch: jest.Mock) {
    const logger = makeLogger();
    const inner: ToolGateway = {
      list: jest.fn(async () => [
        {
          id: 'temporal:start',
          description: 'Start workflow',
          inputSchema: { type: 'object' },
          schemaHash: 'h',
          readOnly: true,
        },
      ]),
      validate: async () => ({ valid: true }),
      execute: jest.fn(async () => ({
        status: 'ok' as const,
        output: {
          workflowId: 'wf-42',
          runId: 'run-42',
          namespace: 'default',
          workflowUrl: 'https://temporal.example/wf-42',
        },
      })),
    };
    const gateway = new AsyncTaskToolGateway({
      inner,
      sources: [makeSource()],
      items: makeItems(),
      audit: makeAudit(),
      clock,
      logger,
      policy: async () => ({}),
      watches: { recordDispatch },
    });
    return { gateway, logger };
  }

  it('records a watch row with runId for non-terminal dispatches', async () => {
    const recordDispatch = jest.fn(async () => undefined);
    const { gateway } = makeGateway(recordDispatch);

    const output = await dispatchAuth.run(
      { trigger: 'model', requestedBy: 'user:default/alice' } as never,
      () =>
        gateway.execute(
          {
            kind: 'tool_call',
            sessionId: 's-1',
            runId: 'r-1',
            seq: 1,
            callId: 'c-1',
            toolId: 'temporal:start',
            input: { workflowId: 'wf-42', args: {} },
            schemaHash: 'h',
            readOnly: true,
            policy: 'allow',
            step: 0,
            position: 0,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
          ctx,
          { signal: new AbortController().signal },
        ),
    );

    expect(output).toEqual(expect.objectContaining({ status: 'ok' }));
    expect(recordDispatch).toHaveBeenCalledTimes(1);
    expect(recordDispatch).toHaveBeenCalledWith({
      sessionId: 's-1',
      taskId: 'wf-42',
      sourceId: 'temporal',
      ownerRef: 'user:default/alice',
      ids: { workflowId: 'wf-42', runId: 'run-42', namespace: 'default' },
      dispatchedAt: '2026-06-01T00:00:00.000Z',
      nextCheckAt: '2026-06-01T00:00:00.000Z',
    });
  });

  it('returns ok and logs warn when recordDispatch throws', async () => {
    const recordDispatch = jest.fn(async () => {
      throw new Error('database unavailable');
    });
    const { gateway, logger } = makeGateway(recordDispatch);

    const output = await dispatchAuth.run(
      { trigger: 'model', requestedBy: 'user:default/alice' } as never,
      () =>
        gateway.execute(
          {
            kind: 'tool_call',
            sessionId: 's-1',
            runId: 'r-1',
            seq: 1,
            callId: 'c-1',
            toolId: 'temporal:start',
            input: { workflowId: 'wf-42', args: {} },
            schemaHash: 'h',
            readOnly: true,
            policy: 'allow',
            step: 0,
            position: 0,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
          ctx,
          { signal: new AbortController().signal },
        ),
    );

    expect(output).toMatchObject({ status: 'ok' });
    expect(recordDispatch).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not record async task watch',
      expect.objectContaining({
        sessionId: 's-1',
        taskId: 'wf-42',
        sourceId: 'temporal',
        error: 'Error',
      }),
    );
  });
});
