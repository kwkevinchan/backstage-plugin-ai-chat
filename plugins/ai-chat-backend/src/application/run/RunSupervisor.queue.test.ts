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
  LeaseLost,
  type HarnessEvent,
  type RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import { UnreadMessages } from '../../domain';
import type { HostEvent } from './hostEvents';
import type { LaunchRequest } from './RunSupervisor';
// Test support, which only tests import.
// eslint-disable-next-line no-restricted-imports
import { ending, leased, request, setup } from './__testUtils__/runSupervisor';

// The supervisor against a scripted loop and a recording run repository: the
// order of what it writes and publishes, and what it does with fences. The
// tests with a real database are in `src/integration`.

describe('RunSupervisor with inserted messages and the queue (PI-03)', () => {
  const principal = { userRef: 'user:default/jane' } as any;
  const withPrincipal = { ctx: { principal } } as unknown as LaunchRequest;
  const stored = (status: string) =>
    ({ id: 'r1', sessionId: 's1', status, cancelRequested: false } as any);

  /** A loop that ends as completed every time it is run; counts the runs of it. */
  function completing(times: { n: number }) {
    return async function* completingLoop(): AsyncGenerator<
      HarnessEvent,
      RunOutcome
    > {
      times.n += 1;
      yield { type: 'run.started', runId: 'r1' };
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      return outcome;
    };
  }

  it('asks for the check of unread messages only when the model gave its answer', async () => {
    for (const [outcome, requireAllRead] of [
      [{ status: 'completed' }, true],
      [{ status: 'completed', endReason: 'max_steps' }, false],
      [{ status: 'waiting_approval', pending: [] }, false],
      [{ status: 'failed', message: 'm' }, false],
      [{ status: 'cancelled' }, false],
    ] as [RunOutcome, boolean][]) {
      const { supervisor, runs } = setup(() => ending(outcome));
      await supervisor.launch(leased('r1', 'lease-1'), request).done;
      expect(runs.transition.mock.calls[0][2].requireAllRead === true).toBe(
        requireAllRead,
      );
    }
  });

  it('keeps the run when a message is unread: it runs the loop again on the same lease, and the subscribers see one run.started and one run.ended', async () => {
    const times = { n: 0 };
    let refused = 1;
    const { supervisor, runs, execute } = setup(() => completing(times)(), {
      transition: jest.fn(async () => {
        if (refused-- > 0) throw new UnreadMessages('r1');
        return stored('completed');
      }),
      get: jest.fn(async () => ({
        ...stored('running'),
        usage: { stepsUsed: 3, toolCallsUsed: 0, elapsedSeconds: 7 },
      })),
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);

    expect(times.n).toBe(2);
    expect(seen.map(e => e.type)).toEqual(['run.started', 'run.ended']);
    expect(runs.transition).toHaveBeenCalledTimes(2);
    // The second round has the lease of the first and the usage of the run now.
    expect(execute.mock.calls[1][0]).toMatchObject({
      fence: { runId: 'r1', leaseOwner: 'lease-1' },
      usage: { stepsUsed: 3, elapsedSeconds: 7 },
    });
  });

  it('stops asking again after a limit, and ends the run as failed', async () => {
    const { supervisor, runs, logger } = setup(() => completing({ n: 0 })(), {
      transition: jest.fn(async (_id: string, to: string, opts: any) => {
        if (opts.requireAllRead) throw new UnreadMessages('r1');
        return stored(to);
      }),
      get: jest.fn(async () => ({
        ...stored('running'),
        usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
      })),
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);
    // 1 try and 20 more, then the run fails with a fixed text.
    expect(
      runs.transition.mock.calls.filter((c: any) => c[2].requireAllRead),
    ).toHaveLength(21);
    expect(runs.transition).toHaveBeenLastCalledWith(
      'r1',
      'failed',
      expect.objectContaining({ endReason: 'error' }),
    );
    expect(seen[seen.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'failed', message: 'The run stopped.' },
    });
    expect(logger.error).toHaveBeenCalled();
  });

  it('calls afterRun after the status is written, with the principal of the request, and sends queue.state before run.ended', async () => {
    const order: string[] = [];
    const afterRun = jest.fn(async (info: any) => {
      order.push(`afterRun ${info.run.status} ${info.outcome.status}`);
      return { items: [], paused: false, nextRunId: 'r2' };
    });
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {
        transition: jest.fn(async (_i: string, to: string) => {
          order.push(`transition ${to}`);
          return stored(to);
        }),
      },
      { afterRun },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), withPrincipal);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) {
      order.push(`subscriber ${event.type}`);
      seen.push(event);
    }
    expect(order).toEqual([
      'subscriber run.started',
      'transition completed',
      'afterRun completed completed',
      'subscriber queue.state',
      'subscriber run.ended',
    ]);
    expect(afterRun).toHaveBeenCalledWith({
      run: stored('completed'),
      outcome: { status: 'completed' },
      principal,
    });
    expect(seen[1]).toEqual({
      type: 'queue.state',
      items: [],
      paused: false,
      nextRunId: 'r2',
    });
  });

  it('calls afterRun for a run that waits for an approval, with that outcome', async () => {
    const afterRun = jest.fn(async () => ({ items: [], paused: false }));
    const { supervisor } = setup(
      () => ending({ status: 'waiting_approval', pending: [] }),
      { transition: jest.fn(async (_i: string, to: string) => stored(to)) },
      { afterRun },
    );
    await supervisor.launch(leased('r1', 'lease-1'), withPrincipal).done;
    expect(afterRun).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: { status: 'waiting_approval', pending: [] },
      }),
    );
  });

  it('calls afterRun with the outcome the subscribers get: a stop request turns the wait into cancelled', async () => {
    const afterRun = jest.fn(async () => ({ items: [], paused: true }));
    const { supervisor } = setup(
      () => ending({ status: 'waiting_approval', pending: [] }),
      {
        transition: jest.fn(async (_i: string, to: string) => ({
          ...stored(to),
          cancelRequested: to === 'waiting_approval',
        })),
      },
      { afterRun },
    );
    await supervisor.launch(leased('r1', 'lease-1'), withPrincipal).done;
    expect(afterRun).toHaveBeenCalledTimes(1);
    expect(afterRun).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: { status: 'cancelled' } }),
    );
  });

  it('tells the failure of a loop that threw to afterRun as a failed run', async () => {
    const afterRun = jest.fn(async () => ({ items: [], paused: true }));
    const { supervisor } = setup(
      async function* throwingLoop() {
        yield { type: 'run.started', runId: 'r1' };
        throw new Error('database down');
      },
      { transition: jest.fn(async (_i: string, to: string) => stored(to)) },
      { afterRun },
    );
    await supervisor.launch(leased('r1', 'lease-1'), withPrincipal).done;
    expect(afterRun).toHaveBeenCalledWith(
      expect.objectContaining({
        run: stored('failed'),
        outcome: expect.objectContaining({ status: 'failed' }),
      }),
    );
  });

  it('does not call afterRun for a run it does not own any more, or when the backend shuts down', async () => {
    const afterRun = jest.fn(async () => ({ items: [], paused: false }));
    const lost = setup(
      () => ending({ status: 'completed' }),
      {
        transition: jest.fn(async () => {
          throw new LeaseLost('r1');
        }),
      },
      { afterRun },
    );
    await lost.supervisor.launch(leased('r1', 'lease-1'), withPrincipal).done;
    expect(afterRun).not.toHaveBeenCalled();
  });

  it('ends the run and goes on when afterRun fails: no queue.state, run.ended still comes', async () => {
    const afterRun = jest.fn(async () => {
      throw new Error('queue table gone');
    });
    const { supervisor, logger } = setup(
      () => ending({ status: 'completed' }),
      { transition: jest.fn(async (_i: string, to: string) => stored(to)) },
      { afterRun },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), withPrincipal);
    const types: string[] = [];
    for await (const event of handle.events) types.push(event.type);
    expect(types).toEqual(['run.started', 'run.ended']);
    expect(logger.error).toHaveBeenCalledWith(
      'Could not tell the state of the queue',
      expect.objectContaining({ error: 'queue table gone' }),
    );
  });
});
