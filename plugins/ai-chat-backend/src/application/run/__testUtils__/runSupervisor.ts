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

import type {
  AdvanceRun,
  HarnessEvent,
  RunFence,
  RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import type { LeasedRun } from '../../../domain';
import {
  RunSupervisor,
  type LaunchRequest,
  type RunSupervisorDeps,
} from '../RunSupervisor';
import type { Logger, RunRepository } from '../../ports';

export const request = {} as LaunchRequest;

export const leased = (runId: string, leaseOwner: string): LeasedRun =>
  ({
    id: runId,
    sessionId: 's1',
    status: 'running',
    usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
    cancelRequested: false,
    startedAt: 'x',
    leaseOwner,
    fence: { runId, leaseOwner },
  } as LeasedRun);

export function setup(
  loop: (
    fence: RunFence,
    signal: AbortSignal,
  ) => AsyncGenerator<HarnessEvent, RunOutcome>,
  overrides: Partial<Record<keyof RunRepository, jest.Mock>> = {},
  extra: Partial<RunSupervisorDeps> = {},
) {
  const calls: string[] = [];
  const runs = {
    transition: jest.fn(async (id: string, to: string, opts: any) => {
      calls.push(`transition ${id} ${to} ${opts?.leaseOwner ?? '-'}`);
    }),
    heartbeat: jest.fn(async () => ({ cancelRequested: false })),
    ...overrides,
  } as unknown as RunRepository;
  const logger: Logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const execute = jest.fn((req: any) => loop(req.fence, req.signal));
  const advance = { execute } as unknown as Pick<AdvanceRun, 'execute'>;
  const supervisor = new RunSupervisor({
    advance,
    runs,
    logger,
    heartbeatMs: 10,
    ...extra,
  });
  return { supervisor, runs: runs as any, logger, calls, execute };
}

export async function* ending(
  outcome: RunOutcome,
): AsyncGenerator<HarnessEvent, RunOutcome> {
  yield { type: 'run.started', runId: 'r1' };
  yield { type: 'run.ended', outcome };
  return outcome;
}

export async function* blocked(
  signal: AbortSignal,
): AsyncGenerator<HarnessEvent, RunOutcome> {
  yield { type: 'run.started', runId: 'r1' };
  // An abort that arrived before this wait still has to end the run.
  await new Promise<void>(resolve => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const outcome: RunOutcome = { status: 'cancelled' };
  yield { type: 'run.ended', outcome };
  return outcome;
}
