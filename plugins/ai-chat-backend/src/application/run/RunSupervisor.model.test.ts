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

import fc from 'fast-check';
import {
  LeaseLost,
  type AdvanceRun,
  type HarnessEvent,
  type RunFence,
  type RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import { BackendBusy, type LeasedRun } from '../../domain';
import { RunSupervisor, type LaunchRequest } from './RunSupervisor';
import type { Logger, RunRepository } from '../ports';

const SEED = 20261209;
const LIMIT = 2;

type RunBehavior = 'complete' | 'fail' | 'cancel' | 'lease-lost';

type ModelState = {
  started: number;
};

type RealSystem = {
  supervisor: RunSupervisor;
  behaviorByRun: Map<string, RunBehavior>;
  activeSessions: Set<string>;
  nextRunSeq: number;
  drains: Promise<void>[];
};

function leasedRun(runId: string, sessionId: string): LeasedRun {
  const leaseOwner = `owner-${runId}`;
  return {
    id: runId,
    sessionId,
    status: 'running',
    usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
    cancelRequested: false,
    startedAt: new Date().toISOString(),
    leaseOwner,
    fence: { runId, leaseOwner },
  } as LeasedRun;
}

function createFakeSystem(): RealSystem {
  const behaviorByRun = new Map<string, RunBehavior>();
  const activeSessions = new Set<string>();

  const runs = {
    transition: jest.fn(async () => {}),
    heartbeat: jest.fn(async () => ({ cancelRequested: false })),
  } as unknown as RunRepository;

  const logger: Logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const advance = {
    execute: (req: { fence: RunFence; signal: AbortSignal }) => {
      const runId = req.fence.runId;
      const behavior = behaviorByRun.get(runId) ?? 'complete';
      return (async function* runLoop(): AsyncGenerator<
        HarnessEvent,
        RunOutcome
      > {
        yield { type: 'run.started', runId };
        await new Promise(resolve => setTimeout(resolve, 2));
        if (behavior === 'lease-lost') {
          throw new LeaseLost(runId);
        }
        if (behavior === 'fail') {
          throw new Error('simulated model failure');
        }
        if (behavior === 'cancel' || req.signal.aborted) {
          const outcome: RunOutcome = { status: 'cancelled' };
          yield { type: 'run.ended', outcome };
          return outcome;
        }
        const outcome: RunOutcome = { status: 'completed' };
        yield { type: 'run.ended', outcome };
        return outcome;
      })();
    },
  } as unknown as Pick<AdvanceRun, 'execute'>;

  const supervisor = new RunSupervisor({
    advance,
    runs,
    logger,
    heartbeatMs: 50,
    concurrentRunsLimit: LIMIT,
  });

  return {
    supervisor,
    behaviorByRun,
    activeSessions,
    nextRunSeq: 0,
    drains: [],
  };
}

class LaunchCommand implements fc.AsyncCommand<ModelState, RealSystem> {
  constructor(readonly sessionId: string, readonly behavior: RunBehavior) {}

  check() {
    return true;
  }

  async run(model: ModelState, real: RealSystem): Promise<void> {
    if (real.activeSessions.has(this.sessionId)) {
      return;
    }

    const runId = `run-${++real.nextRunSeq}`;
    real.behaviorByRun.set(runId, this.behavior);

    try {
      const handle = real.supervisor.launch(
        leasedRun(runId, this.sessionId),
        {} as LaunchRequest,
      );
      real.activeSessions.add(this.sessionId);
      model.started += 1;
      const activeCount = real.supervisor.activeRunIds().length;
      if (activeCount > LIMIT) {
        throw new Error(
          `activeRunIds (${activeCount}) exceeded LIMIT ${LIMIT}`,
        );
      }

      if (this.behavior === 'cancel') {
        real.supervisor.cancel(runId);
      }

      const drain = (async () => {
        try {
          for await (const _ev of handle.events) {
            // drain stream
          }
        } finally {
          real.activeSessions.delete(this.sessionId);
        }
      })();
      real.drains.push(drain);
    } catch (err) {
      if (!(err instanceof BackendBusy)) {
        throw new Error(`expected BackendBusy, got ${String(err)}`);
      }
    }

    const activeAfter = real.supervisor.activeRunIds().length;
    if (activeAfter > LIMIT) {
      throw new Error(`activeRunIds (${activeAfter}) exceeded LIMIT ${LIMIT}`);
    }
  }

  toString() {
    return `LaunchCommand(session=${this.sessionId}, behavior=${this.behavior})`;
  }
}

class SettleCommand implements fc.AsyncCommand<ModelState, RealSystem> {
  check() {
    return true;
  }

  async run(_model: ModelState, real: RealSystem): Promise<void> {
    await Promise.allSettled(real.drains.splice(0));
    await new Promise(resolve => setTimeout(resolve, 10));
    const activeAfter = real.supervisor.activeRunIds().length;
    if (activeAfter > LIMIT) {
      throw new Error(
        `activeRunIds (${activeAfter}) exceeded LIMIT ${LIMIT} after settle`,
      );
    }
  }

  toString() {
    return 'SettleCommand()';
  }
}

describe('RunSupervisor concurrency slot conservation model checking (fc.commands)', () => {
  it('never exceeds concurrentRunsLimit and always returns activeRunIds to 0 after settlement', async () => {
    const commandArb = fc.commands(
      [
        fc
          .tuple(
            fc.constantFrom('sess-a', 'sess-b', 'sess-c'),
            fc.constantFrom<RunBehavior>(
              'complete',
              'fail',
              'cancel',
              'lease-lost',
            ),
          )
          .map(([sid, behavior]) => new LaunchCommand(sid, behavior)),
        fc.constant(new SettleCommand()),
      ],
      { maxCommands: 10 },
    );

    await fc.assert(
      fc.asyncProperty(commandArb, async cmds => {
        const model: ModelState = { started: 0 };
        const real = createFakeSystem();
        try {
          await fc.asyncModelRun(() => ({ model, real }), cmds);
          await Promise.allSettled(real.drains);
          await new Promise(resolve => setTimeout(resolve, 15));
          expect(real.supervisor.activeRunIds()).toEqual([]);
        } finally {
          await real.supervisor.shutdown(0);
        }
      }),
      { seed: SEED, numRuns: 20 },
    );
  });
});
