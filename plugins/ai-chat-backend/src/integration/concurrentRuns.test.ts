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
  callTool,
  say,
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { ItemLog } from '@kwkevinchan/ai-chat-harness';
import { BackendBusy } from '../domain';
import type { RunSlot } from '../application/RunSupervisor';
import {
  createWorld,
  drain,
  jane,
  RecordingMetrics,
  until,
} from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']>;

const writeCall = callTool('m1', 'demo:write', { name: 'x' });

/** The sum of the changes of the up-down counter: the places taken now. */
const placesTaken = (metrics: RecordingMetrics) =>
  metrics.of('ai_chat.run.active').reduce((sum, m) => sum + m.value, 0);

describe('the runs of one backend (concurrentRunsLimit)', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld({ runsPerUser: 10 });
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function backend(...args: Parameters<World['backend']>): Backend {
    const b = world.backend(...args);
    open.push(b.supervisor);
    return b;
  }

  async function send(host: Backend, sessionId: string, text = 'go') {
    return host.useCases.sendMessage.execute({
      principal: jane,
      sessionId,
      text,
    });
  }

  /** A run that goes on until it is stopped; it holds its place. */
  async function runningRun(host: Backend) {
    const callsBefore = host.model.inputs.length;
    const session = await world.newSession();
    const handle = await send(host, session.id);
    await until(
      async () =>
        (await world.runRow(handle.runId)).status === 'running' &&
        host.model.inputs.length > callsBefore,
    );
    return { session, handle };
  }

  async function stop(
    host: Backend,
    run: Awaited<ReturnType<typeof runningRun>>,
  ) {
    await host.useCases.cancelRun.execute({
      principal: jane,
      sessionId: run.session.id,
      runId: run.handle.runId,
    });
    await drain(run.handle);
  }

  /** A run that stops at a tool that needs an approval. */
  async function waitingRun(host: Backend) {
    const session = await world.newSession();
    const handle = await send(host, session.id);
    const events = await drain(handle);
    const ended = events[events.length - 1] as any;
    expect((await world.runRow(handle.runId)).status).toBe('waiting_approval');
    return {
      session,
      handle,
      callId: (ended.outcome.pending as any[])[0].callId as string,
    };
  }

  it('refuses a message beyond the limit with BackendBusy before the run exists, and writes nothing', async () => {
    const metrics = new RecordingMetrics();
    const host = backend([waitForAbort, waitForAbort], {
      concurrentRunsLimit: 2,
      metrics,
    });
    const first = await runningRun(host);
    const second = await runningRun(host);
    const third = await world.newSession();
    const runsBefore = await world.runCount();

    const refused = send(host, third.id, 'one more');
    await expect(refused).rejects.toBeInstanceOf(BackendBusy);
    await expect(refused).rejects.toMatchObject({ retryAfterSeconds: 3 });
    expect(await world.runCount()).toBe(runsBefore);
    expect(await world.items.read(third.id)).toEqual([]);
    expect(placesTaken(metrics)).toBe(2);
    expect(metrics.of('ai_chat.run.refused')).toEqual([
      { name: 'ai_chat.run.refused', value: 1, attributes: {} },
    ]);

    await stop(host, first);
    await stop(host, second);
    expect(placesTaken(metrics)).toBe(0);
  });

  it('starts only N of N + 1 messages that come in at the same time', async () => {
    const limit = 3;
    const host = backend(Array(limit).fill(waitForAbort), {
      concurrentRunsLimit: limit,
    });
    const sessions = await Promise.all(
      Array.from({ length: limit + 1 }, () => world.newSession()),
    );

    const results = await Promise.allSettled(
      sessions.map(session => send(host, session.id)),
    );

    const started = results.flatMap(r =>
      r.status === 'fulfilled' ? [r.value] : [],
    );
    const refused = results.flatMap(r =>
      r.status === 'rejected' ? [r.reason] : [],
    );
    expect(started).toHaveLength(limit);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(BackendBusy);
    expect(await world.runCount()).toBe(limit);
    expect(host.supervisor.activeRunIds().sort()).toEqual(
      started.map(h => h.runId).sort(),
    );
    const refusedSession =
      sessions[results.findIndex(r => r.status === 'rejected')];
    expect(await world.items.read(refusedSession.id)).toEqual([]);
  });

  it('frees the place when the run completes, is stopped, or fails', async () => {
    const host = backend(
      [[say('done')], waitForAbort, new Error('model down'), [say('again')]],
      { concurrentRunsLimit: 1 },
    );
    const completed = await world.newSession();
    await drain(await send(host, completed.id));
    await until(() => host.supervisor.activeRunIds().length === 0);
    expect((await world.items.read(completed.id)).map(i => i.kind)).toContain(
      'agent_message',
    );

    const stopped = await runningRun(host);
    await expect(send(host, completed.id, 'blocked')).rejects.toBeInstanceOf(
      BackendBusy,
    );
    await stop(host, stopped);
    await until(() => host.supervisor.activeRunIds().length === 0);

    const failed = await world.newSession();
    const handle = await send(host, failed.id);
    await drain(handle);
    await until(() => host.supervisor.activeRunIds().length === 0);
    expect((await world.runRow(handle.runId)).status).toBe('failed');

    await drain(await send(host, completed.id, 'after all of them'));
  }, 20000);

  it('frees the place of a run that cannot start', async () => {
    let failAppend = true;
    const host = backend([[say('done')]], {
      concurrentRunsLimit: 1,
      items: inner =>
        new Proxy(inner, {
          get(target, prop) {
            const value = Reflect.get(target, prop);
            if (prop === 'append') {
              return (...args: Parameters<ItemLog['append']>) => {
                if (failAppend) {
                  failAppend = false;
                  return Promise.reject(new Error('database down'));
                }
                return target.append(...args);
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          },
        }),
    });
    const session = await world.newSession();
    await expect(send(host, session.id)).rejects.toThrow('database down');
    expect(host.supervisor.activeRunIds()).toEqual([]);

    await drain(await send(host, session.id, 'again'));
  });

  it('gives no place to a run that waits for an approval', async () => {
    const host = backend([[writeCall], [say('other')]], {
      concurrentRunsLimit: 1,
    });
    await waitingRun(host);
    const other = await world.newSession();
    const handle = await send(host, other.id);
    await drain(handle);
    expect((await world.runRow(handle.runId)).status).toBe('completed');
  });

  it('refuses the decision and the resume while the backend is full; the decision is stored and the run goes on once a place is free', async () => {
    const host = backend([[writeCall], waitForAbort, [say('done')]], {
      concurrentRunsLimit: 1,
    });
    const waiting = await waitingRun(host);
    const busy = await runningRun(host);

    await expect(
      host.useCases.decideApproval.execute({
        principal: jane,
        sessionId: waiting.session.id,
        callId: waiting.callId,
        decision: 'allow',
      }),
    ).rejects.toBeInstanceOf(BackendBusy);
    const items = await world.items.read(waiting.session.id);
    expect(items.filter(i => i.kind === 'approval')).toHaveLength(1);
    expect(await world.runRow(waiting.handle.runId)).toMatchObject({
      status: 'waiting_approval',
    });
    expect(world.actions.count('demo:write')).toBe(0);

    await expect(
      host.useCases.resumeRun.execute({
        principal: jane,
        sessionId: waiting.session.id,
      }),
    ).rejects.toBeInstanceOf(BackendBusy);
    expect(await world.runRow(waiting.handle.runId)).toMatchObject({
      status: 'waiting_approval',
    });

    await stop(host, busy);
    const resumed = await host.useCases.resumeRun.execute({
      principal: jane,
      sessionId: waiting.session.id,
    });
    await drain(resumed!);
    expect(world.actions.count('demo:write')).toBe(1);
    expect(await world.runRow(waiting.handle.runId)).toMatchObject({
      status: 'completed',
    });
  });

  it('refuses to continue the queue while the backend is full, and keeps the queue', async () => {
    const host = backend([[writeCall], waitForAbort], {
      concurrentRunsLimit: 1,
    });
    const waiting = await waitingRun(host);
    await host.useCases.queueMessage.execute({
      principal: jane,
      sessionId: waiting.session.id,
      text: 'later',
    });
    await host.useCases.cancelRun.execute({
      principal: jane,
      sessionId: waiting.session.id,
      runId: waiting.handle.runId,
    });
    const busy = await runningRun(host);

    await expect(
      host.useCases.resumeQueue.execute({
        principal: jane,
        sessionId: waiting.session.id,
      }),
    ).rejects.toBeInstanceOf(BackendBusy);
    expect(
      (await world.queue.list(waiting.session.id)).map(m => m.text),
    ).toEqual(['later']);
    await stop(host, busy);
  });

  it('pauses the queue, without an error, when another request took the place of the run that ended', async () => {
    let grab = false;
    let grabbed: RunSlot | undefined;
    const host = backend([[writeCall], [say('done')]], {
      concurrentRunsLimit: 1,
      aroundTransition: async (info, call) => {
        const run = await call();
        if (info.to === 'completed') grab = true;
        return run;
      },
    });
    // Another request takes the place between the end of the run and the
    // start of the next message of the queue.
    const get = world.sessions.get.bind(world.sessions);
    jest.spyOn(world.sessions, 'get').mockImplementation(async id => {
      if (grab) {
        try {
          grabbed = host.supervisor.reserve();
          grab = false;
        } catch {
          // The run that ended still holds its place.
        }
      }
      return get(id);
    });
    const waiting = await waitingRun(host);
    await host.useCases.queueMessage.execute({
      principal: jane,
      sessionId: waiting.session.id,
      text: 'later',
    });

    const decided = await host.useCases.decideApproval.execute({
      principal: jane,
      sessionId: waiting.session.id,
      callId: waiting.callId,
      decision: 'allow',
    });
    const events = await drain(decided.run!);

    expect(grabbed).toBeDefined();
    const queueState = events.find(e => e.type === 'queue.state') as any;
    expect(queueState).toMatchObject({ paused: true });
    expect(queueState.nextRunId).toBeUndefined();
    expect(queueState.items.map((m: any) => m.text)).toEqual(['later']);
    expect(await world.runRow(waiting.handle.runId)).toMatchObject({
      status: 'completed',
    });
    expect(host.logger.error).not.toHaveBeenCalled();
    expect(
      (await world.queue.list(waiting.session.id)).map(m => m.text),
    ).toEqual(['later']);
    grabbed!.release();
  });
});
