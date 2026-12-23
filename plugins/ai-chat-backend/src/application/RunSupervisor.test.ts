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
  type AdvanceRun,
  type HarnessEvent,
  type RunFence,
  type RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import {
  BackendBusy,
  ShuttingDown,
  UnreadMessages,
  type LeasedRun,
} from '../domain';
import type { HostEvent } from './hostEvents';
import { createNotifyExpired } from './notifyExpired';
import {
  BUSY_RETRY_AFTER_SECONDS,
  RunSupervisor,
  type LaunchRequest,
  type RunSupervisorDeps,
} from './RunSupervisor';
import {
  DelegatingExpiredRunNotifier,
  type ExpiredRunNotifier,
  type Logger,
  type RunCancelNotice,
  type RunCancelSignal,
  type RunRepository,
} from './ports';

// The supervisor against a scripted loop and a recording run repository: the
// order of what it writes and publishes, and what it does with fences. The
// tests with a real database are in `src/integration`.

const request = {} as LaunchRequest;

const leased = (runId: string, leaseOwner: string): LeasedRun =>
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

function setup(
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

async function* ending(
  outcome: RunOutcome,
): AsyncGenerator<HarnessEvent, RunOutcome> {
  yield { type: 'run.started', runId: 'r1' };
  yield { type: 'run.ended', outcome };
  return outcome;
}

async function* blocked(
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

describe('RunSupervisor', () => {
  it('writes the status of the run before it tells the subscribers that the run ended', async () => {
    const { supervisor, calls } = setup(() =>
      ending({ status: 'waiting_approval', pending: [] }),
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const event of handle.events) {
      if (event.type === 'run.ended') {
        calls.push('subscriber saw run.ended');
      }
    }
    expect(calls).toEqual([
      'transition r1 waiting_approval lease-1',
      'subscriber saw run.ended',
    ]);
  });

  it('names the session on a normal end, after the subscribers see that it ended', async () => {
    let named = false;
    let releaseName!: () => void;
    const gate = new Promise<void>(resolve => {
      releaseName = resolve;
    });
    const { supervisor, calls } = setup(
      () => ending({ status: 'completed' }),
      {
        transition: jest.fn(async (id: string, to: string, opts: any) => {
          calls.push(`transition ${id} ${to} ${opts?.leaseOwner ?? '-'}`);
          return { id, sessionId: 's1', status: to };
        }),
      },
      {
        nameSession: async info => {
          expect(info.outcome).toEqual({ status: 'completed' });
          expect(info.signal.aborted).toBe(false);
          calls.push('nameSession');
          await gate;
          named = true;
        },
      },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const events: HostEvent[] = [];
    // The stream ends once run.ended is published, while naming is still going:
    // a client that reads the stream does not wait for the title.
    let sawEnd = false;
    for await (const event of handle.events) {
      events.push(event);
      if (event.type === 'run.ended') {
        sawEnd = true;
        calls.push('subscriber saw run.ended');
      }
    }
    expect(sawEnd).toBe(true);
    expect(named).toBe(false);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    releaseName();
    await handle.done;
    expect(named).toBe(true);
    expect(calls).toEqual([
      'transition r1 completed lease-1',
      'nameSession',
      'subscriber saw run.ended',
    ]);
  });

  it.each([
    { status: 'waiting_approval' as const, pending: [] },
    { status: 'completed' as const, endReason: 'max_steps' as const },
    { status: 'failed' as const, message: 'm' },
    { status: 'cancelled' as const },
  ])('does not name the session for %j', async outcome => {
    const nameSession = jest.fn(async () => undefined);
    const { supervisor } = setup(
      () => ending(outcome),
      {
        transition: jest.fn(async () => ({ id: 'r1', sessionId: 's1' })),
      },
      { nameSession },
    );
    await supervisor.launch(leased('r1', 'lease-1'), request).done;
    expect(nameSession).not.toHaveBeenCalled();
  });

  it('still publishes a completed end when naming the session throws', async () => {
    const { supervisor, logger } = setup(
      () => ending({ status: 'completed' }),
      {
        transition: jest.fn(async () => ({
          id: 'r1',
          sessionId: 's1',
          status: 'completed',
        })),
      },
      {
        nameSession: async () => {
          throw new Error('title model down');
        },
      },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);
    expect(seen[seen.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    await handle.done;
    expect(logger.error).toHaveBeenCalledWith(
      'Could not name the session',
      expect.objectContaining({ runId: 'r1', error: 'title model down' }),
    );
  });

  it.each([
    [{ status: 'completed' as const }, 'completed'],
    [
      { status: 'completed' as const, endReason: 'timeout' as const },
      'completed',
    ],
    [{ status: 'cancelled' as const }, 'cancelled'],
    [{ status: 'failed' as const, message: 'm' }, 'failed'],
  ])(
    'maps the outcome %j to the status %s, with the lease owner',
    async (outcome, status) => {
      const { supervisor, runs } = setup(() => ending(outcome));
      await supervisor.launch(leased('r1', 'lease-1'), request).done;
      expect(runs.transition).toHaveBeenCalledWith(
        'r1',
        status,
        expect.objectContaining({ leaseOwner: 'lease-1' }),
      );
    },
  );

  it('logs the name and the status of the cause of a failure and of a failed summary, not its text, and keeps it from the subscribers', async () => {
    const { supervisor, logger } = setup(async function* () {
      yield { type: 'summary.failed', cause: new Error('provider said x') };
      const outcome: RunOutcome = {
        status: 'failed',
        message: 'The model call failed.',
        cause: Object.assign(new TypeError('provider said y'), {
          status: 502,
        }),
      };
      yield { type: 'run.ended', outcome };
      return outcome;
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);
    expect(logger.warn).toHaveBeenCalledWith('A summary could not be made', {
      runId: 'r1',
      errorName: 'Error',
    });
    expect(logger.error).toHaveBeenCalledWith('A run failed', {
      runId: 'r1',
      errorName: 'TypeError',
      errorStatus: 502,
    });
    expect(
      JSON.stringify([
        ...(logger.warn as jest.Mock).mock.calls,
        ...(logger.error as jest.Mock).mock.calls,
      ]),
    ).not.toContain('provider said');
    expect(seen).toEqual([
      { type: 'summary.failed' },
      {
        type: 'run.ended',
        outcome: { status: 'failed', message: 'The model call failed.' },
      },
    ]);
    expect(JSON.stringify(seen)).not.toContain('provider said');
  });

  it('keeps a model failure reason for subscribers and stores model_<reason>', async () => {
    const outcome: RunOutcome = {
      status: 'failed',
      message:
        'The model server is receiving too many requests. Wait a moment, then retry.',
      reason: 'rate_limited',
      cause: Object.assign(new Error('slow down SECRET-BODY'), { status: 429 }),
    };
    const { supervisor, runs } = setup(async function* () {
      yield { type: 'run.ended', outcome };
      return outcome;
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);
    expect(seen[seen.length - 1]).toEqual({
      type: 'run.ended',
      outcome: {
        status: 'failed',
        message:
          'The model server is receiving too many requests. Wait a moment, then retry.',
        reason: 'rate_limited',
      },
    });
    expect(JSON.stringify(seen)).not.toContain('SECRET-BODY');
    expect(runs.transition).toHaveBeenCalledWith(
      'r1',
      'failed',
      expect.objectContaining({ endReason: 'model_rate_limited' }),
    );
  });

  it('keeps the cause of a port error from the subscribers too', async () => {
    const { supervisor } = setup(async function* () {
      yield { type: 'run.started', runId: 'r1' };
      throw new Error('secret text of the database');
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const seen: HostEvent[] = [];
    for await (const event of handle.events) seen.push(event);
    expect(JSON.stringify(seen)).not.toContain('secret');
    expect(seen[seen.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'failed', message: 'The run stopped.' },
    });
  });

  it('does not stop the loop when a renewal fails for another reason than a lost lease', async () => {
    let beats = 0;
    let aborted = false;
    const { supervisor, runs, logger } = setup(
      async function* (_fence, signal) {
        yield { type: 'run.started', runId: 'r1' };
        const until = Date.now() + 2000;
        while (beats < 4 && Date.now() < until) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        aborted = signal.aborted;
        const outcome: RunOutcome = { status: 'completed' };
        yield { type: 'run.ended', outcome };
        return outcome;
      },
      {
        heartbeat: jest.fn(async () => {
          beats += 1;
          if (beats === 2) throw new Error('connection timeout');
          return { cancelRequested: false };
        }),
      },
    );
    await supervisor.launch(leased('r1', 'lease-1'), request).done;
    expect(beats).toBeGreaterThanOrEqual(4);
    expect(aborted).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not renew the lease of a run',
      expect.objectContaining({ error: 'connection timeout' }),
    );
    expect(runs.transition).toHaveBeenCalledWith(
      'r1',
      'completed',
      expect.anything(),
    );
  });

  it('cancels a run whose stop request came after the last heartbeat of the loop, when it waits for an approval', async () => {
    const { supervisor, runs } = setup(
      () => ending({ status: 'waiting_approval', pending: [] }),
      {
        transition: jest.fn(async (id: string, to: string) => {
          return { id, status: to, cancelRequested: to === 'waiting_approval' };
        }),
      },
    );
    await supervisor.launch(leased('r1', 'lease-1'), request).done;
    expect(runs.transition).toHaveBeenNthCalledWith(
      1,
      'r1',
      'waiting_approval',
      { leaseOwner: 'lease-1' },
    );
    expect(runs.transition).toHaveBeenNthCalledWith(2, 'r1', 'cancelled', {
      endReason: 'user',
    });
  });

  it('tells the subscribers the run is cancelled, not waiting, when a stop request turns the wait into a cancellation', async () => {
    const pending = [{ kind: 'tool_call', callId: 'c1' }] as any;
    const { supervisor } = setup(
      () => ending({ status: 'waiting_approval', pending }),
      {
        transition: jest.fn(async (id: string, to: string) => ({
          id,
          status: to,
          cancelRequested: to === 'waiting_approval',
        })),
      },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const ended: HarnessEvent[] = [];
    for await (const event of handle.events) {
      if (event.type === 'run.ended') ended.push(event);
    }
    expect(ended).toEqual([
      { type: 'run.ended', outcome: { status: 'cancelled' } },
    ]);
  });

  it('tells the subscribers the run waits for an approval when no stop request came', async () => {
    const pending = [{ kind: 'tool_call', callId: 'c1' }] as any;
    const { supervisor } = setup(() =>
      ending({ status: 'waiting_approval', pending }),
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const ended: HarnessEvent[] = [];
    for await (const event of handle.events) {
      if (event.type === 'run.ended') ended.push(event);
    }
    expect(ended).toEqual([
      { type: 'run.ended', outcome: { status: 'waiting_approval', pending } },
    ]);
  });

  it('keeps the fence of a run until its loop ends, and drops it when the loop throws', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const { supervisor } = setup(async function* () {
      yield { type: 'run.started', runId: 'r1' };
      await gate;
      throw new LeaseLost('r1');
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    expect(supervisor.activeRunIds()).toEqual(['r1']);
    release();
    await handle.done;
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it('a loop that ends does not remove the fence of the loop that replaced it', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let n = 0;
    const { supervisor } = setup(async function* (_fence, signal) {
      n += 1;
      if (n === 1) {
        // The first loop waits, then ends.
        yield { type: 'run.started', runId: 'r1' };
        await gate;
        const outcome: RunOutcome = { status: 'completed' };
        yield { type: 'run.ended', outcome };
        return outcome;
      }
      return yield* blocked(signal);
    });
    const first = supervisor.launch(leased('r1', 'lease-1'), request);
    // The run is carried on with a new lease while the old loop is closing.
    const second = supervisor.launch(leased('r1', 'lease-2'), request);
    release();
    await first.done;
    expect(supervisor.activeRunIds()).toEqual(['r1']);
    expect(supervisor.cancel('r1')).toBe(true);
    await second.done;
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it('stops the loop when the timer finds the lease lost, and leaves the status alone', async () => {
    const { supervisor, runs } = setup((_fence, signal) => blocked(signal), {
      heartbeat: jest.fn(async () => {
        throw new LeaseLost('r1');
      }),
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    await handle.done;
    expect(runs.transition).toHaveBeenCalledWith(
      'r1',
      'cancelled',
      expect.anything(),
    );
    // The repository answers a transition without the lease with LeaseLost;
    // here it is only a call that the real one would refuse.
  });

  it('shutdown marks a run that is still going expired with the lease owner, and only then', async () => {
    const { supervisor, calls } = setup((_fence, signal) => blocked(signal));
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    expect(supervisor.accepting).toBe(true);
    await supervisor.shutdown(10);
    await handle.done;
    expect(supervisor.accepting).toBe(false);
    expect(calls).toEqual(['transition r1 expired lease-1']);
    expect(() => supervisor.launch(leased('r2', 'lease-9'), request)).toThrow(
      /shutting down/,
    );
  });

  it('shutdown skips a run whose lease is lost, and waits for one that is quick', async () => {
    const lost = setup((_fence, signal) => blocked(signal), {
      transition: jest.fn(async () => {
        throw new LeaseLost('r1');
      }),
    });
    const handle = lost.supervisor.launch(leased('r1', 'lease-1'), request);
    await lost.supervisor.shutdown(10);
    await handle.done;
    expect(lost.logger.error).not.toHaveBeenCalled();

    const quick = setup(() => ending({ status: 'completed' }));
    const done = quick.supervisor.launch(leased('r1', 'lease-1'), request);
    await quick.supervisor.shutdown(1000);
    await done.done;
    expect(quick.calls).toEqual(['transition r1 completed lease-1']);
  });

  it('subscribe gives a later subscriber the events from then on', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const { supervisor } = setup(async function* () {
      yield { type: 'run.started', runId: 'r1' };
      await gate;
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      return outcome;
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    await new Promise(resolve => setTimeout(resolve, 5));
    const late = supervisor.subscribe('r1')!;
    expect(supervisor.subscribe('nope')).toBeUndefined();
    release();
    const seen: string[] = [];
    for await (const event of late) seen.push(event.type);
    await handle.done;
    expect(seen).toEqual(['run.ended']);
  });

  it('gives no subscription once run.ended went out, so nobody waits for an end that will not come', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const { supervisor } = setup(async function* endedButRunning() {
      yield { type: 'run.started', runId: 'r1' };
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      // The loop is not over yet: the generator still has to return.
      await gate;
      return outcome;
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const event of handle.events) {
      if (event.type === 'run.ended') break;
    }
    expect(supervisor.activeRunIds()).toEqual(['r1']);
    expect(supervisor.subscribe('r1')).toBeUndefined();
    release();
    await handle.done;
  });
});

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

describe('RunSupervisor activity (B-05)', () => {
  const storedRun = {
    id: 'r1',
    sessionId: 's1',
    cancelRequested: false,
  };

  async function activities(outcome: RunOutcome): Promise<string[]> {
    const seen: string[] = [];
    const { supervisor } = setup(
      () => ending(outcome),
      { transition: jest.fn(async () => storedRun) },
      {
        notify: async (_sessionId, activity) => {
          seen.push(activity);
        },
      },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const _event of handle.events) {
      // Reads the run to its end.
    }
    await handle.done;
    await new Promise(resolve => setImmediate(resolve));
    return seen;
  }

  it('tells the notifier when a run starts, waits, completes, or ends without a reply', async () => {
    expect(await activities({ status: 'completed' })).toEqual([
      'running',
      'replied',
    ]);
    expect(
      await activities({ status: 'waiting_approval', pending: [] }),
    ).toEqual(['running', 'waiting_approval']);
    expect(
      await activities({ status: 'failed', message: 'The run stopped.' }),
    ).toEqual(['running', 'idle']);
    expect(await activities({ status: 'cancelled' })).toEqual([
      'running',
      'idle',
    ]);

    const notify = jest.fn(async () => {});
    const expired = setup(
      (_fence, signal) => blocked(signal),
      {
        transition: jest.fn(async () => storedRun),
      },
      { notify },
    );
    const expiring = expired.supervisor.launch(
      leased('r1', 'lease-1'),
      request,
    );
    await new Promise(resolve => setImmediate(resolve));
    expect(notify).toHaveBeenCalledWith('s1', 'running');
    await expired.supervisor.shutdown(10);
    await expiring.done;
    await new Promise(resolve => setImmediate(resolve));
    expect(notify).toHaveBeenCalledWith('s1', 'idle');

    const failing = jest.fn(async () => {
      throw new Error('signals down');
    });
    const { supervisor, logger } = setup(
      () => ending({ status: 'completed' }),
      { transition: jest.fn(async () => storedRun) },
      { notify: failing },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const _event of handle.events) {
      // The run ends even though the notifier throws.
    }
    await expect(handle.done).resolves.toBeUndefined();
    await new Promise(resolve => setImmediate(resolve));
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not notify the activity of a session',
      expect.objectContaining({ sessionId: 's1' }),
    );
  });

  it('keeps the text of the open agent message until that item is stored', async () => {
    let releaseDraft!: () => void;
    let releaseEnd!: () => void;
    const draftOpen = new Promise<void>(resolve => (releaseDraft = resolve));
    const endOpen = new Promise<void>(resolve => (releaseEnd = resolve));
    let stage = 0;
    const { supervisor } = setup(async function* openDraftLoop() {
      yield { type: 'run.started', runId: 'r1' };
      yield { type: 'item.started', draftId: 'd1', kind: 'agent_message' };
      yield { type: 'item.delta', draftId: 'd1', text: 'Hel' };
      stage = 1;
      await draftOpen;
      yield {
        type: 'item.completed',
        draftId: 'd1',
        item: { kind: 'agent_message', text: 'Hello', seq: 2 } as any,
      };
      stage = 2;
      await endOpen;
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      return outcome;
    });
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(stage).toBe(1);
    expect(supervisor.openDraft('r1')).toEqual({
      draftId: 'd1',
      text: 'Hel',
      emittedSeq: 0,
    });
    releaseDraft();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(stage).toBe(2);
    expect(supervisor.openDraft('r1')).toBeUndefined();
    releaseEnd();
    await handle.done;
    expect(supervisor.openDraft('r1')).toBeUndefined();
  });
});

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

describe('RunSupervisor places (concurrentRunsLimit)', () => {
  const principal = { userRef: 'user:default/jane' } as any;
  const withPrincipal = { ctx: { principal } } as unknown as LaunchRequest;

  function counting() {
    const changes: number[] = [];
    let refused = 0;
    return {
      changes,
      refused: () => refused,
      telemetry: {
        runPlace: (change: 1 | -1) => changes.push(change),
        runRefused: () => {
          refused += 1;
        },
      },
    };
  }

  it('takes at most concurrentRunsLimit places and refuses the next with BackendBusy and the wait', () => {
    const count = counting();
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {},
      {
        concurrentRunsLimit: 2,
        telemetry: count.telemetry,
      },
    );
    const a = supervisor.reserve();
    supervisor.reserve();
    let refused: unknown;
    try {
      supervisor.reserve();
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(BackendBusy);
    expect((refused as BackendBusy).retryAfterSeconds).toBe(
      BUSY_RETRY_AFTER_SECONDS,
    );
    expect(count.refused()).toBe(1);

    a.release();
    a.release();
    expect(() => supervisor.reserve()).not.toThrow();
    expect(count.changes).toEqual([1, 1, -1, 1]);
  });

  it('runs nothing with a limit of 0', () => {
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {},
      {
        concurrentRunsLimit: 0,
      },
    );
    expect(() => supervisor.reserve()).toThrow(BackendBusy);
    expect(() =>
      supervisor.launch(leased('r1', 'lease-1'), withPrincipal),
    ).toThrow(BackendBusy);
  });

  it('refuses with ShuttingDown, not BackendBusy, once the shutdown began', async () => {
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {},
      {
        concurrentRunsLimit: 0,
      },
    );
    await supervisor.shutdown(0);
    expect(() => supervisor.reserve()).toThrow(ShuttingDown);
  });

  it('keeps the place of a launched run until its status is written, and frees it before the queue starts the next run', async () => {
    let free: boolean | undefined;
    const box: { supervisor?: RunSupervisor } = {};
    let releaseLoop!: () => void;
    const gate = new Promise<void>(resolve => {
      releaseLoop = resolve;
    });
    async function* gated(): AsyncGenerator<HarnessEvent, RunOutcome> {
      yield { type: 'run.started', runId: 'r1' };
      await gate;
      const outcome: RunOutcome = { status: 'completed' };
      yield { type: 'run.ended', outcome };
      return outcome;
    }
    const { supervisor } = setup(
      gated,
      {
        transition: jest.fn(async (id: string, to: string) => ({
          id,
          sessionId: 's1',
          status: to,
        })),
      },
      {
        concurrentRunsLimit: 1,
        afterRun: async () => {
          // What the queue does: it asks for a place for its next run.
          box.supervisor!.reserve().release();
          free = true;
          return { items: [], paused: false };
        },
      },
    );
    box.supervisor = supervisor;
    const slot = supervisor.reserve();
    const handle = supervisor.launch(leased('r1', 'lease-1'), withPrincipal, {
      slot,
    });
    // A release by the caller after the launch leaves the place to the loop.
    slot.release();
    expect(() => supervisor.reserve()).toThrow(BackendBusy);

    releaseLoop();
    await handle.done;
    expect(free).toBe(true);
    expect(() => supervisor.reserve()).not.toThrow();
  });

  it('frees the place of a loop that throws', async () => {
    // eslint-disable-next-line require-yield
    async function* broken(): AsyncGenerator<HarnessEvent, RunOutcome> {
      throw new Error('port down');
    }
    const { supervisor } = setup(broken, {}, { concurrentRunsLimit: 1 });
    const handle = supervisor.launch(leased('r1', 'lease-1'), withPrincipal);
    await handle.done;
    expect(() => supervisor.reserve()).not.toThrow();
  });

  it('starts a loop on a reserved place only once', () => {
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {},
      {
        concurrentRunsLimit: 2,
      },
    );
    const slot = supervisor.reserve();
    supervisor.launch(leased('r1', 'lease-1'), withPrincipal, { slot });
    expect(() =>
      supervisor.launch(leased('r2', 'lease-2'), withPrincipal, { slot }),
    ).toThrow('A place for a run can start one run only');
  });
});

/**
 * A signal the test pushes. `emit` calls the handler even after unsubscribe,
 * so a notice that races with shutdown is still delivered to the supervisor.
 */
class StickyCancelSignal implements RunCancelSignal {
  private handler?: (notice: RunCancelNotice) => void;
  unsubscribed = false;
  readonly notified: string[] = [];

  async notify(runId: string): Promise<void> {
    this.notified.push(runId);
  }

  subscribe(handler: (notice: RunCancelNotice) => void): () => void {
    this.handler = handler;
    return () => {
      this.unsubscribed = true;
    };
  }

  async close(): Promise<void> {}

  emit(notice: RunCancelNotice): void {
    this.handler?.(notice);
  }
}

describe('RunSupervisor and the cancel signal', () => {
  it('aborts a run it holds when the signal says that run was cancelled', async () => {
    let signal!: AbortSignal;
    const cancelSignal = new StickyCancelSignal();
    const { supervisor, runs } = setup(
      (_fence, abort) => {
        signal = abort;
        return blocked(abort);
      },
      {},
      { cancelSignal, heartbeatMs: 60_000 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    cancelSignal.emit({ type: 'cancel', runId: 'r1' });
    await handle.done;
    expect(signal.aborted).toBe(true);
    expect(runs.transition).toHaveBeenCalledWith(
      'r1',
      'cancelled',
      expect.objectContaining({ leaseOwner: 'lease-1', endReason: 'user' }),
    );
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it('ignores a signal for a run it does not hold', async () => {
    let signal!: AbortSignal;
    const cancelSignal = new StickyCancelSignal();
    const { supervisor } = setup(
      (_fence, abort) => {
        signal = abort;
        return blocked(abort);
      },
      {},
      { cancelSignal, heartbeatMs: 60_000 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    cancelSignal.emit({ type: 'cancel', runId: 'other' });
    expect(signal.aborted).toBe(false);
    expect(supervisor.activeRunIds()).toEqual(['r1']);
    supervisor.cancel('r1');
    await handle.done;
  });

  it('heartbeats the runs it holds when the listener is back, and stops one that was cancelled', async () => {
    let signal!: AbortSignal;
    const cancelSignal = new StickyCancelSignal();
    const { supervisor, runs } = setup(
      (_fence, abort) => {
        signal = abort;
        return blocked(abort);
      },
      { heartbeat: jest.fn(async () => ({ cancelRequested: true })) },
      { cancelSignal, heartbeatMs: 60_000 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    cancelSignal.emit({ type: 'ready' });
    await handle.done;
    expect(signal.aborted).toBe(true);
    expect(runs.heartbeat).toHaveBeenCalledWith({
      runId: 'r1',
      leaseOwner: 'lease-1',
    });
    expect(supervisor.activeRunIds()).toEqual([]);
  });

  it('unsubscribes on shutdown and does not abort from a signal after that', async () => {
    const cancelSignal = new StickyCancelSignal();
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      {},
      { cancelSignal, heartbeatMs: 60_000 },
    );
    await supervisor.launch(leased('r1', 'lease-1'), request).done;
    const cancel = jest.spyOn(supervisor, 'cancel');
    await supervisor.shutdown(0);
    expect(cancelSignal.unsubscribed).toBe(true);
    cancelSignal.emit({ type: 'cancel', runId: 'r1' });
    cancelSignal.emit({ type: 'ready' });
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe('RunSupervisor: the lease timer and a step that does not stop', () => {
  async function* stuck(): AsyncGenerator<HarnessEvent, RunOutcome> {
    yield { type: 'run.started', runId: 'r1' };
    // A step that does not look at the signal.
    await new Promise<never>(() => {});
    throw new Error('unreachable');
  }

  const transitioned = (calls: string[]) =>
    jest.fn(async (id: string, to: string, opts: any) => {
      calls.push(`transition ${id} ${to} ${opts?.leaseOwner ?? '-'}`);
      return { id, sessionId: 's1', status: to };
    });

  it('stops renewing the lease once the status is written, so a LeaseLost then does not abort the title', async () => {
    const calls: string[] = [];
    const heartbeat = jest.fn(async () => {
      // Once the run is over its lease is released: renewing it fails.
      if (calls.some(call => call.startsWith('transition'))) {
        throw new LeaseLost('r1');
      }
      return { cancelRequested: false };
    });
    let abortedDuringNaming: boolean | undefined;
    let titled = false;
    const { supervisor } = setup(
      () => ending({ status: 'completed' }),
      { transition: transitioned(calls), heartbeat },
      {
        nameSession: async info => {
          // Several heartbeat intervals pass while the title is made.
          await new Promise(resolve => setTimeout(resolve, 80));
          abortedDuringNaming = info.signal.aborted;
          if (!info.signal.aborted) titled = true;
        },
      },
    );

    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const _event of handle.events) {
      // read to the end
    }
    await handle.done;

    expect(abortedDuringNaming).toBe(false);
    expect(titled).toBe(true);
    const beats = heartbeat.mock.calls.length;
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(heartbeat.mock.calls.length).toBe(beats);
  });

  it('ignores a heartbeat that was on its way when the status was written', async () => {
    const calls: string[] = [];
    let answer!: (error: Error) => void;
    const heartbeat = jest.fn(
      () =>
        new Promise<{ cancelRequested: boolean }>((_resolve, reject) => {
          answer = reject;
        }),
    );
    let abortedDuringNaming: boolean | undefined;
    const { supervisor } = setup(
      async function* () {
        yield { type: 'run.started', runId: 'r1' };
        // The first heartbeat is sent meanwhile and does not answer yet.
        await new Promise(resolve => setTimeout(resolve, 20));
        const outcome: RunOutcome = { status: 'completed' };
        yield { type: 'run.ended', outcome };
        return outcome;
      },
      { transition: transitioned(calls), heartbeat },
      {
        heartbeatMs: 5,
        nameSession: async info => {
          await new Promise(resolve => setTimeout(resolve, 30));
          // The old heartbeat fails only now.
          answer(new LeaseLost('r1'));
          await new Promise(resolve => setTimeout(resolve, 10));
          abortedDuringNaming = info.signal.aborted;
        },
      },
    );

    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const _event of handle.events) {
      // read to the end
    }
    await handle.done;

    expect(abortedDuringNaming).toBe(false);
  });

  it('gives up a step that does not stop after a stop request: ends the run, frees the place, stops renewing', async () => {
    const calls: string[] = [];
    const heartbeat = jest.fn(async () => ({ cancelRequested: false }));
    const { supervisor, logger } = setup(
      () => stuck(),
      { transition: transitioned(calls), heartbeat },
      { stopGraceMs: 30, concurrentRunsLimit: 1 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const events: HostEvent[] = [];
    const reading = (async () => {
      for await (const event of handle.events) events.push(event);
    })();
    // The only place is taken by the run.
    expect(() => supervisor.reserve()).toThrow(BackendBusy);
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(supervisor.cancel('r1')).toBe(true);
    // Within the grace the run is still held.
    expect(calls).toEqual([]);

    await handle.done;
    await reading;

    expect(calls).toEqual(['transition r1 cancelled lease-1']);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'cancelled' },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('did not stop'),
      { runId: 'r1' },
    );
    supervisor.reserve().release();
    expect(supervisor.activeRunIds()).toEqual([]);
    const beats = heartbeat.mock.calls.length;
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(heartbeat.mock.calls.length).toBe(beats);
  });

  it('gives up a stuck step when a heartbeat says a stop was requested', async () => {
    const calls: string[] = [];
    const { supervisor } = setup(
      () => stuck(),
      {
        transition: transitioned(calls),
        heartbeat: jest.fn(async () => ({ cancelRequested: true })),
      },
      { stopGraceMs: 20 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    for await (const _event of handle.events) {
      // read to the end
    }
    await handle.done;
    expect(calls).toEqual(['transition r1 cancelled lease-1']);
  });

  it('writes no status for a stuck step when the lease is lost: the run is not ours', async () => {
    const calls: string[] = [];
    const { supervisor } = setup(
      () => stuck(),
      {
        transition: transitioned(calls),
        heartbeat: jest.fn(async () => {
          throw new LeaseLost('r1');
        }),
      },
      { stopGraceMs: 20, concurrentRunsLimit: 1 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    const events: HostEvent[] = [];
    for await (const event of handle.events) events.push(event);
    await handle.done;

    expect(calls).toEqual([]);
    expect(events[events.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'failed' },
    });
    supervisor.reserve().release();
  });

  it('does not give up a step that ends within the grace', async () => {
    const calls: string[] = [];
    const { supervisor } = setup(
      (_fence, signal) => blocked(signal),
      { transition: transitioned(calls) },
      { stopGraceMs: 200 },
    );
    const handle = supervisor.launch(leased('r1', 'lease-1'), request);
    setTimeout(() => supervisor.cancel('r1'), 10);
    await handle.done;
    expect(calls).toEqual(['transition r1 cancelled lease-1']);
  });
});
