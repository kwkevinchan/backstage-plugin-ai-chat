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

import { LeaseLost } from '@kwkevinchan/ai-chat-harness';
import type { LeasedRun } from '../../domain';
import { createNotifyExpired } from './notifyExpired';
import type { RunSupervisorDeps } from './RunSupervisor';
import {
  DelegatingExpiredRunNotifier,
  type ExpiredRunNotifier,
} from '../ports';
// Test support, which only tests import.
// eslint-disable-next-line no-restricted-imports
import { blocked, leased, request, setup } from './__testUtils__/runSupervisor';

// The supervisor against a scripted loop and a recording run repository: the
// order of what it writes and publishes, and what it does with fences. The
// tests with a real database are in `src/integration`.

describe('RunSupervisor shutdown notices (H-04a)', () => {
  const inSession = (runId: string, sessionId: string): LeasedRun => ({
    ...leased(runId, `lease-${runId}`),
    sessionId,
  });
  const sessions = {
    get: jest.fn(async (id: string) => ({
      id,
      agentId: 'guide',
      ownerRef: 'user:default/jane',
      title: `Title of ${id}`,
    })),
  };

  function expiring(
    notifier: ExpiredRunNotifier,
    extra: Partial<RunSupervisorDeps> = {},
  ) {
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const sessionOf: Record<string, string> = {};
    const env = setup(
      (_fence, signal) => blocked(signal),
      {
        transition: jest.fn(async (id: string) => {
          if (id === 'r-lost') throw new LeaseLost(id);
          return { id, sessionId: sessionOf[id], status: 'expired' };
        }),
      },
      {
        logger,
        sessions: sessions as never,
        notifyExpired: createNotifyExpired({
          notifier,
          logger,
          linkPath: '/chat',
          telemetry: extra?.telemetry?.notificationSent
            ? { notificationSent: extra.telemetry.notificationSent }
            : undefined,
        }),
        ...extra,
      },
    );
    const launch = (runId: string, sessionId: string) => {
      sessionOf[runId] = sessionId;
      return env.supervisor.launch(inSession(runId, sessionId), request);
    };
    return { ...env, logger, launch, sessions };
  }

  it('sends one notice per session whose run it marked expired, and none for a run it does not hold', async () => {
    const notifier = { notifyExpired: jest.fn(async () => undefined) };
    const notificationSent = jest.fn();
    const { supervisor, launch } = expiring(notifier, {
      telemetry: {
        runPlace: jest.fn(),
        runRefused: jest.fn(),
        notificationSent,
      },
    });
    const handles = [
      launch('r1', 's1'),
      launch('r2', 's1'),
      launch('r3', 's2'),
      launch('r-lost', 's3'),
    ];

    await supervisor.shutdown(10);
    await Promise.all(handles.map(handle => handle.done));

    expect(notifier.notifyExpired.mock.calls).toEqual([
      [
        {
          ownerRef: 'user:default/jane',
          sessionId: 's1',
          sessionTitle: 'Title of s1',
          link: '/chat/s1',
        },
      ],
      [
        {
          ownerRef: 'user:default/jane',
          sessionId: 's2',
          sessionTitle: 'Title of s2',
          link: '/chat/s2',
        },
      ],
    ]);
    expect(notificationSent.mock.calls).toEqual([
      ['shutdown', 'ok'],
      ['shutdown', 'ok'],
    ]);
  });

  it('only logs a warning when a notice cannot be sent', async () => {
    const notifier = {
      notifyExpired: jest.fn(async () => {
        throw new Error('notifications down');
      }),
    };
    const notificationSent = jest.fn();
    const { supervisor, launch, logger, runs } = expiring(notifier, {
      telemetry: {
        runPlace: jest.fn(),
        runRefused: jest.fn(),
        notificationSent,
      },
    });
    const handle = launch('r1', 's1');

    await expect(supervisor.shutdown(10)).resolves.toBeUndefined();
    await handle.done;

    expect(runs.transition).toHaveBeenCalledWith('r1', 'expired', {
      leaseOwner: 'lease-r1',
      endReason: 'shutdown',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not send an expired-run notification',
      { sessionId: 's1', error: 'notifications down' },
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(notificationSent.mock.calls).toEqual([['shutdown', 'failed']]);
  });

  it('skips session lookup and records no metrics when the notifications module is not installed', async () => {
    const delegating = new DelegatingExpiredRunNotifier();
    const notificationSent = jest.fn();
    const failingSessions = {
      get: jest.fn(async () => {
        throw new Error('db closed');
      }),
    };
    const { supervisor, launch, logger } = expiring(delegating, {
      sessions: failingSessions as never,
      telemetry: {
        runPlace: jest.fn(),
        runRefused: jest.fn(),
        notificationSent,
      },
    });
    const handle = launch('r1', 's1');

    await expect(supervisor.shutdown(10)).resolves.toBeUndefined();
    await handle.done;

    expect(failingSessions.get).not.toHaveBeenCalled();
    expect(notificationSent).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  describe('with a notice that never ends', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('stops waiting after 10 seconds, at the same time as the onRunEnd hooks, without double-counting late settlements', async () => {
      let settleLate: (() => void) | undefined;
      const notifier = {
        notifyExpired: () =>
          new Promise<void>(resolve => {
            settleLate = resolve;
          }),
      };
      const drain = jest.fn(
        (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
      );
      const runEnded = Object.assign(() => undefined, { drain });
      const notificationSent = jest.fn();
      const { supervisor, launch, logger } = expiring(notifier, {
        runEnded,
        telemetry: {
          runPlace: jest.fn(),
          runRefused: jest.fn(),
          notificationSent,
        },
      });
      launch('r1', 's1');

      let finished = false;
      const shutdown = supervisor.shutdown(10).then(() => {
        finished = true;
      });
      await jest.advanceTimersByTimeAsync(9_000);
      expect(drain).toHaveBeenCalledWith(10_000);
      expect(finished).toBe(false);
      await jest.advanceTimersByTimeAsync(1_100);
      await shutdown;
      expect(finished).toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        'The expired-run notifications did not finish in 10000 ms at shutdown',
      );
      expect(notificationSent).toHaveBeenCalledWith('shutdown', 'timeout');

      // Settling after the timeout must not emit a second ok/failed increment.
      settleLate?.();
      await Promise.resolve();
      await Promise.resolve();
      expect(notificationSent.mock.calls).toEqual([['shutdown', 'timeout']]);
    });
  });
});
