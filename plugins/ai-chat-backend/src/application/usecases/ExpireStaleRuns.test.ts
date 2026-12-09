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

import type { Run } from '../../domain';
import {
  DelegatingExpiredRunNotifier,
  NoopExpiredRunNotifier,
  type RunRepository,
} from '../ports';
import { createNotifyExpired } from '../notifyExpired';
import type { RunEnded } from '../runEnded';
import { ExpireStaleRuns } from './ExpireStaleRuns';

const runOf = (id: string, sessionId: string): Run => ({
  id,
  sessionId,
  status: 'expired',
  endReason: 'lease_expired',
  usage: { stepsUsed: 1, toolCallsUsed: 0, elapsedSeconds: 2 },
  cancelRequested: false,
  startedAt: '2026-01-01T00:00:00.000Z',
  endedAt: '2026-01-01T00:01:00.000Z',
});

async function until(condition: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}

describe('ExpireStaleRuns', () => {
  it('tells the onRunEnd hooks about each expired run, and skips one whose session cannot be read', async () => {
    const runs = {
      expireStale: async () => ['run-1', 'run-2'],
      get: async (id: string) =>
        runOf(id, id === 'run-1' ? 'session-1' : 'session-gone'),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => {
        if (id === 'session-gone') throw new Error('no such session');
        return { id, agentId: 'guide', ownerRef: 'user:default/jane' };
      },
    } as never;
    const ended: Parameters<RunEnded>[0][] = [];
    const runEnded = Object.assign(
      (info: Parameters<RunEnded>[0]) => void ended.push(info),
      { drain: async () => undefined },
    );
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const ids = await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      runEnded,
    }).execute();

    expect(ids).toEqual(['run-1', 'run-2']);
    await until(() => logger.warn.mock.calls.length === 2);
    expect(ended).toEqual([
      {
        run: runOf('run-1', 'session-1'),
        agentId: 'guide',
        userRef: 'user:default/jane',
      },
    ]);
    expect(logger.warn).toHaveBeenLastCalledWith(
      'Could not read the session of an expired run',
      { runId: 'run-2', sessionId: 'session-gone', error: 'no such session' },
    );
  });

  it('notifies the owner once per session, with the title and the link, and reads each session once per run', async () => {
    const runs = {
      expireStale: async () => ['run-1', 'run-2', 'run-3'],
      get: async (id: string) =>
        runOf(id, id === 'run-3' ? 'session-2' : 'session-1'),
    } as unknown as RunRepository;
    const sessions = {
      get: jest.fn(async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
        ...(id === 'session-1' && { title: 'Deploy checks' }),
      })),
    };
    const notifier = { notifyExpired: jest.fn(async () => undefined) };
    const ended: Parameters<RunEnded>[0][] = [];
    const runEnded = Object.assign(
      (info: Parameters<RunEnded>[0]) => void ended.push(info),
      { drain: async () => undefined },
    );
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const ids = await new ExpireStaleRuns({
      runs,
      logger,
      sessions: sessions as never,
      runEnded,
      notifyExpired: createNotifyExpired({ notifier, logger }),
    }).execute();

    expect(ids).toEqual(['run-1', 'run-2', 'run-3']);
    await until(() => ended.length === 3);
    expect(notifier.notifyExpired.mock.calls).toEqual([
      [
        {
          ownerRef: 'user:default/jane',
          sessionId: 'session-1',
          sessionTitle: 'Deploy checks',
          link: '/ai-chat/session-1',
        },
      ],
      [
        {
          ownerRef: 'user:default/jane',
          sessionId: 'session-2',
          link: '/ai-chat/session-2',
        },
      ],
    ]);
    expect(sessions.get).toHaveBeenCalledTimes(3);
  });

  it('links to the configured path of the chat page', async () => {
    const runs = {
      expireStale: async () => ['run-1'],
      get: async (id: string) => runOf(id, 'session/1'),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
      }),
    } as never;
    const notifier = { notifyExpired: jest.fn(async () => undefined) };
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: createNotifyExpired({
        notifier,
        logger,
        linkPath: '/tools/chat',
      }),
    }).execute();

    await until(() => notifier.notifyExpired.mock.calls.length === 1);
    expect(notifier.notifyExpired).toHaveBeenCalledWith({
      ownerRef: 'user:default/jane',
      sessionId: 'session/1',
      link: '/tools/chat/session%2F1',
    });
  });

  it('does not fail or send notifications when no expiredRunNotifier is installed', async () => {
    const runs = {
      expireStale: async () => ['run-1'],
      get: jest.fn(async (id: string) => runOf(id, 'session-1')),
    } as unknown as RunRepository;
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const ids = await new ExpireStaleRuns({
      runs,
      logger,
    }).execute();

    expect(ids).toEqual(['run-1']);
    expect(runs.get).not.toHaveBeenCalled();
  });

  it('keeps the run expired, logs a warning, and still runs hooks when the notifier throws', async () => {
    const runs = {
      expireStale: async () => ['run-1'],
      get: async (id: string) => runOf(id, 'session-1'),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
        title: 'Deploy checks',
      }),
    } as never;
    const notifier = {
      notifyExpired: jest.fn(async () => {
        throw new Error('notification service down');
      }),
    };
    const ended: Parameters<RunEnded>[0][] = [];
    const runEnded = Object.assign(
      (info: Parameters<RunEnded>[0]) => void ended.push(info),
      { drain: async () => undefined },
    );
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const ids = await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      runEnded,
      notifyExpired: createNotifyExpired({ notifier, logger }),
    }).execute();

    expect(ids).toEqual(['run-1']);
    await until(() => ended.length === 1);
    expect(ended[0].run.status).toBe('expired');
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not send an expired-run notification',
      { sessionId: 'session-1', error: 'notification service down' },
    );
  });

  it('records ai_chat.notification.sent for ok and failed deliveries and skips when uninstalled', async () => {
    const runs = {
      expireStale: async () => ['run-1'],
      get: async (id: string) => runOf(id, 'session-1'),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
        title: 'Deploy checks',
      }),
    } as never;
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const notificationSent = jest.fn();

    // Uninstalled notifiers must not record metrics.
    const noopNotify = createNotifyExpired({
      notifier: new NoopExpiredRunNotifier(),
      logger,
      telemetry: { notificationSent },
    });
    expect(noopNotify.isActive?.()).toBe(false);
    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: noopNotify,
    }).execute();

    const delegating = new DelegatingExpiredRunNotifier();
    const delegatingNotify = createNotifyExpired({
      notifier: delegating,
      logger,
      telemetry: { notificationSent },
    });
    expect(delegatingNotify.isActive?.()).toBe(false);
    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: delegatingNotify,
    }).execute();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(notificationSent).not.toHaveBeenCalled();

    // Installing a real notifier activates delivery and metrics.
    delegating.use({ notifyExpired: async () => true });
    expect(delegatingNotify.isActive?.()).toBe(true);
    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: delegatingNotify,
    }).execute();
    await until(() => notificationSent.mock.calls.length === 1);

    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: createNotifyExpired({
        notifier: { notifyExpired: async () => false },
        logger,
        telemetry: { notificationSent },
      }),
    }).execute();
    await until(() => notificationSent.mock.calls.length === 2);

    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      notifyExpired: createNotifyExpired({
        notifier: {
          notifyExpired: async () => {
            throw new Error('notification service down');
          },
        },
        logger,
        telemetry: { notificationSent },
      }),
    }).execute();
    await until(() => notificationSent.mock.calls.length === 3);

    expect(notificationSent.mock.calls).toEqual([
      ['lease_expired', 'ok'],
      ['lease_expired', 'failed'],
      ['lease_expired', 'failed'],
    ]);
  });

  it('audits run-approval-timeout and passes approval_timeout notification reason only for approval timeouts', async () => {
    const runs = {
      expireStale: async () => ['run-lease', 'run-approval'],
      get: async (id: string) => ({
        ...runOf(id, id === 'run-lease' ? 'session-1' : 'session-2'),
        endReason: id === 'run-approval' ? 'approval_timeout' : 'lease_expired',
      }),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
      }),
    } as never;
    const audited: unknown[] = [];
    const spanSuccess = jest.fn(async () => undefined);
    const audit = {
      begin: jest.fn(async (event: unknown) => {
        audited.push(event);
        return { success: spanSuccess, fail: jest.fn(async () => undefined) };
      }),
    };
    const notificationSent = jest.fn();
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      audit,
      notifyExpired: createNotifyExpired({
        notifier: { notifyExpired: async () => true },
        logger,
        telemetry: { notificationSent },
      }),
    }).execute();

    await until(() => notificationSent.mock.calls.length === 2);
    expect(audited).toEqual([
      {
        eventId: 'run-approval-timeout',
        actorRef: 'user:default/jane',
        sessionId: 'session-2',
        runId: 'run-approval',
      },
    ]);
    expect(spanSuccess).toHaveBeenCalledTimes(1);
    expect(notificationSent.mock.calls).toEqual([
      ['lease_expired', 'ok'],
      ['approval_timeout', 'ok'],
    ]);
  });

  it('keeps expiring and runs hooks when auditing approval_timeout throws', async () => {
    const runs = {
      expireStale: async () => ['run-approval'],
      get: async (id: string) => ({
        ...runOf(id, 'session-1'),
        endReason: 'approval_timeout',
      }),
    } as unknown as RunRepository;
    const sessions = {
      get: async (id: string) => ({
        id,
        agentId: 'guide',
        ownerRef: 'user:default/jane',
      }),
    } as never;
    const audit = {
      begin: jest.fn(async () => {
        throw new Error('auditor unavailable');
      }),
    };
    const ended: Parameters<RunEnded>[0][] = [];
    const runEnded = Object.assign(
      (info: Parameters<RunEnded>[0]) => void ended.push(info),
      { drain: async () => undefined },
    );
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

    const ids = await new ExpireStaleRuns({
      runs,
      logger,
      sessions,
      audit,
      runEnded,
    }).execute();

    expect(ids).toEqual(['run-approval']);
    await until(() => ended.length === 1);
    expect(ended[0].run.endReason).toBe('approval_timeout');
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not record an approval-timeout audit event',
      {
        runId: 'run-approval',
        sessionId: 'session-1',
        error: 'auditor unavailable',
      },
    );
  });
});
