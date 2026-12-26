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
import { BackendBusy } from '../../domain';
import type { HostEvent } from './hostEvents';
import type { RunCancelNotice, RunCancelSignal } from '../ports';
// Test support, which only tests import.
// eslint-disable-next-line no-restricted-imports
import {
  blocked,
  ending,
  leased,
  request,
  setup,
} from './__testUtils__/runSupervisor';

// The supervisor against a scripted loop and a recording run repository: the
// order of what it writes and publishes, and what it does with fences. The
// tests with a real database are in `src/integration`.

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
