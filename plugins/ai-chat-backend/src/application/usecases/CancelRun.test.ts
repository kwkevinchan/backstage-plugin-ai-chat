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

import type { Principal, Run, Session } from '../../domain';
import type { Logger, RunCancelSignal } from '../ports';
import { CancelRun } from './CancelRun';

const jane: Principal = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
  credentials: {},
};

const session = {
  id: 's1',
  ownerRef: jane.userRef,
  agentId: 'default',
  enabledToolsets: [],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as Session;

const run = {
  id: 'r1',
  sessionId: 's1',
  status: 'running',
  cancelRequested: true,
  usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
  startedAt: '2026-01-01T00:00:00.000Z',
} as Run;

/**
 * `notify` fails after the request is stored. The cancel still succeeds:
 * the replica that runs the loop finds the request at its next heartbeat.
 */
describe('CancelRun and the cancel signal', () => {
  it.each([
    [
      'rejects',
      async () => {
        throw new Error('notify down');
      },
    ],
    [
      'throws',
      () => {
        throw new Error('notify down');
      },
    ],
  ] as const)(
    'still stores the cancel when notify %s',
    async (_label, notify) => {
      const span = { success: jest.fn(), fail: jest.fn() };
      const logger: Logger = {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      };
      const supervisor = { cancel: jest.fn(() => true) };
      const requestCancel = jest.fn(async () => true);
      const signal: RunCancelSignal = {
        notify: notify as RunCancelSignal['notify'],
        subscribe: () => () => {},
        close: async () => {},
      };
      const useCase = new CancelRun({
        sessions: { get: async () => session } as never,
        shares: { listBySession: async () => [] } as never,
        access: {
          canReadSession: async () => true,
          canCancelRun: async () => true,
        } as never,
        runs: {
          get: async () => run,
          requestCancel,
        } as never,
        supervisor: supervisor as never,
        audit: { begin: async () => span } as never,
        logger,
        cancelSignal: signal,
      });

      await expect(
        useCase.execute({
          principal: jane,
          sessionId: 's1',
          runId: 'r1',
        }),
      ).resolves.toBe(true);

      expect(requestCancel).toHaveBeenCalledWith('r1');
      expect(supervisor.cancel).toHaveBeenCalledWith('r1');
      expect(span.fail).not.toHaveBeenCalled();
      expect(span.success).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not announce the cancel of a run',
        expect.objectContaining({ runId: 'r1', error: 'notify down' }),
      );
    },
  );
});
