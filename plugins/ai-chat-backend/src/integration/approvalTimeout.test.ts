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

import { mockServices } from '@backstage/backend-test-utils';
import type { ItemLog } from '@kwkevinchan/ai-chat-harness';
import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import { BackstageExpiredRunNotifier } from '../adapters/backstage/BackstageExpiredRunNotifier';
import { RunNotWaiting, TooManyActiveRuns } from '../domain';
import { createWorld, drain, jane, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']>;

const writeCall = callTool('m1', 'demo:write', { name: 'payments' });

/**
 * End-to-end approval timeout flows on a real database (SQLite here,
 * PostgreSQL 18 in CI): expiry of `waiting_approval` runs, audit record,
 * `runsPerUser` slot release, queued message handling, multi-backend single
 * winner, and mutual exclusion with concurrent approval decisions.
 */
describe('approval timeout (approvalTimeoutSeconds)', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld({ approvalTimeoutSeconds: 60 });
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function backend(...args: Parameters<World['backend']>) {
    const b = world.backend(...args);
    open.push(b.supervisor);
    return b;
  }

  async function startWaitingRun(b: Backend, sessionId: string) {
    const handle = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId,
      text: 'restart payments',
    });
    await drain(handle);
    const view = await b.useCases.getSession.execute({
      principal: jane,
      sessionId,
    });
    expect(view.run?.status).toBe('waiting_approval');
    expect(view.awaitingDecision).toHaveLength(1);
    return { runId: handle.runId, callId: view.awaitingDecision[0] };
  }

  it('expires a waiting_approval run after approvalTimeoutSeconds, leaves the tool unexecuted, and audits run-approval-timeout', async () => {
    const session = await world.newSession();
    const b = backend([[writeCall], [say('done')]]);
    const { runId } = await startWaitingRun(b, session.id);

    // Still within timeout: stays waiting_approval.
    world.clock.advance(60);
    expect(await b.useCases.expireStaleRuns.execute()).toEqual([]);
    expect(
      (
        await b.useCases.getSession.execute({
          principal: jane,
          sessionId: session.id,
        })
      ).run?.status,
    ).toBe('waiting_approval');

    // Past approvalTimeoutSeconds: expires with end_reason = approval_timeout.
    world.clock.advance(1);
    expect(await b.useCases.expireStaleRuns.execute()).toEqual([runId]);

    const view = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(view.run).toBeUndefined();
    expect(view.awaitingDecision).toEqual([]);
    expect(view.runs).toEqual([
      expect.objectContaining({
        id: runId,
        status: 'expired',
        endReason: 'approval_timeout',
      }),
    ]);
    // Tool never ran and has no tool_result item.
    expect(world.actions.invocations).toEqual([]);
    expect(view.items.filter(i => i.kind === 'tool_result')).toEqual([]);

    await until(() =>
      world.audit.events.some(
        e => e.eventId === 'run-approval-timeout' && e.outcome === 'success',
      ),
    );
    const timeoutEvents = world.audit.events.filter(
      e => e.eventId === 'run-approval-timeout',
    );
    expect(timeoutEvents).toEqual([
      {
        eventId: 'run-approval-timeout',
        actorRef: jane.userRef,
        sessionId: session.id,
        runId,
        outcome: 'success',
      },
    ]);
  });

  it('frees the runsPerUser slot once the waiting run expires', async () => {
    await world.cleanup();
    world = await createWorld({
      runsPerUser: 1,
      approvalTimeoutSeconds: 60,
    });
    const firstSession = await world.newSession();
    const secondSession = await world.newSession();
    const b = backend([[writeCall], [say('second session ok')]]);
    const { runId } = await startWaitingRun(b, firstSession.id);

    // While waiting for approval, the user's single slot is occupied.
    await expect(
      b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: secondSession.id,
        text: 'hello from session 2',
      }),
    ).rejects.toBeInstanceOf(TooManyActiveRuns);

    // Once approval times out, the slot is freed and session 2 can run.
    world.clock.advance(61);
    expect(await b.useCases.expireStaleRuns.execute()).toEqual([runId]);

    const second = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: secondSession.id,
      text: 'hello from session 2',
    });
    await drain(second);
    const view = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: secondSession.id,
    });
    expect(view.runs?.[0]).toMatchObject({ status: 'completed' });
  });

  it('pauses a queued message on approval_timeout (matching run expiry rules) and lets resumeQueue start it', async () => {
    const session = await world.newSession();
    const b = backend([[writeCall], [say('queued answer')]]);
    const { runId } = await startWaitingRun(b, session.id);

    await b.useCases.queueMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'follow up after waiting',
    });
    expect(
      (
        await b.useCases.getSession.execute({
          principal: jane,
          sessionId: session.id,
        })
      ).queue,
    ).toMatchObject({ paused: false });

    world.clock.advance(61);
    expect(await b.useCases.expireStaleRuns.execute()).toEqual([runId]);

    // Expiry does not auto-send the queue; it pauses it so the user can continue.
    const afterExpiry = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(afterExpiry.queue.paused).toBe(true);
    expect(afterExpiry.queue.items.map(q => q.text)).toEqual([
      'follow up after waiting',
    ]);
    expect(await world.runCount()).toBe(1);

    // Resuming the queue now starts and completes the queued message.
    const resumed = await b.useCases.resumeQueue.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(resumed).toBeDefined();
    await drain(resumed!);
    expect(await world.runCount()).toBe(2);
    const afterResume = await b.useCases.getSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    expect(afterResume.queue.items).toEqual([]);
    expect(afterResume.runs).toEqual([
      expect.objectContaining({
        id: runId,
        status: 'expired',
        endReason: 'approval_timeout',
      }),
      expect.objectContaining({
        id: resumed!.runId,
        status: 'completed',
      }),
    ]);
  });

  it.each([
    ['zh-TW', 'AI Chat 的回覆中斷了'],
    [undefined, 'AI chat reply interrupted'],
  ])(
    'notifies the owner in the language of the app that sent the message (%s)',
    async (language, title) => {
      const send = jest.fn(async (_notification: unknown) => {});
      const b = backend([[writeCall]], {
        expiredRunNotifier: new BackstageExpiredRunNotifier(
          { send },
          mockServices.logger.mock(),
        ),
      });
      const session = await world.newSession();
      await drain(
        await b.useCases.sendMessage.execute({
          principal: jane,
          sessionId: session.id,
          text: 'restart payments',
          language,
        }),
      );

      world.clock.advance(61);
      await b.useCases.expireStaleRuns.execute();
      await until(() => send.mock.calls.length === 1);

      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ title }),
        }),
      );
    },
  );

  it('expires once across two backends racing expireStaleRuns, auditing and notifying once', async () => {
    const session = await world.newSession();
    const notifier = { notifyExpired: jest.fn(async () => true) };
    const a = backend([[writeCall]], { expiredRunNotifier: notifier });
    const b = backend([], { expiredRunNotifier: notifier });
    const { runId } = await startWaitingRun(a, session.id);

    world.clock.advance(61);
    const [fromA, fromB] = await Promise.all([
      a.useCases.expireStaleRuns.execute(),
      b.useCases.expireStaleRuns.execute(),
    ]);
    expect([...fromA, ...fromB]).toEqual([runId]);

    await until(() => notifier.notifyExpired.mock.calls.length === 1);
    await until(
      () =>
        world.audit.events.filter(e => e.eventId === 'run-approval-timeout')
          .length === 1,
    );
    expect(notifier.notifyExpired).toHaveBeenCalledTimes(1);
    expect(
      world.audit.events.filter(e => e.eventId === 'run-approval-timeout'),
    ).toHaveLength(1);
  });

  describe('mutual exclusion between approval and timeout', () => {
    it('when timeout wins before approval is stored: DecideApproval gets RunNotWaiting, no approval is stored, and the tool does not run', async () => {
      const session = await world.newSession();
      const b = backend([[writeCall], [say('never called')]]);
      const { runId, callId } = await startWaitingRun(b, session.id);

      // Wrap items.append so timeout commits right after DecideApproval checks
      // run.status === 'waiting_approval' and right before items.append runs.
      let expiredBeforeAppend: string[] | undefined;
      const racing = backend([[say('never called')]], {
        items: (inner: ItemLog) => ({
          read: (...args) => inner.read(...args),
          latestPlanUpdate: (...args) => inner.latestPlanUpdate(...args),
          append: async (sid, drafts, fence) => {
            if (drafts.some(d => d.kind === 'approval')) {
              world.clock.advance(61);
              expiredBeforeAppend = await b.useCases.expireStaleRuns.execute();
            }
            return inner.append(sid, drafts, fence);
          },
        }),
      });

      await expect(
        racing.useCases.decideApproval.execute({
          principal: jane,
          sessionId: session.id,
          callId,
          decision: 'allow',
        }),
      ).rejects.toBeInstanceOf(RunNotWaiting);
      expect(expiredBeforeAppend).toEqual([runId]);

      expect(world.actions.invocations).toEqual([]);
      const items = await world.items.read(session.id);
      expect(items.filter(i => i.kind === 'approval')).toEqual([]);
      expect(await world.runRow(runId)).toMatchObject({
        status: 'expired',
        end_reason: 'approval_timeout',
      });
    });

    it('when approval is stored before timeout checks: expireStaleRuns skips it and the approved tool executes to completion', async () => {
      const session = await world.newSession();
      const b = backend([[writeCall], [say('approved and ran')]]);
      const { runId, callId } = await startWaitingRun(b, session.id);

      // Clock is already past approvalTimeoutSeconds when DecideApproval stores
      // the approval, and expireStaleRuns runs right after append commits and
      // right before resumeIfDecided calls acquireLease.
      world.clock.advance(61);
      let expiredDuringRace: string[] | undefined;
      const racing = backend([[say('approved and ran')]], {
        items: (inner: ItemLog) => ({
          read: (...args) => inner.read(...args),
          latestPlanUpdate: (...args) => inner.latestPlanUpdate(...args),
          append: async (sid, drafts, fence) => {
            const written = await inner.append(sid, drafts, fence);
            if (drafts.some(d => d.kind === 'approval')) {
              expiredDuringRace = await b.useCases.expireStaleRuns.execute();
            }
            return written;
          },
        }),
      });

      const result = await racing.useCases.decideApproval.execute({
        principal: jane,
        sessionId: session.id,
        callId,
        decision: 'allow',
      });
      expect(expiredDuringRace).toEqual([]);
      expect(result.decision).toBe('allow');
      expect(result.run).toBeDefined();
      await drain(result.run!);

      expect(world.actions.invocations).toHaveLength(1);
      expect(world.actions.invocations[0].id).toBe('demo:write');
      expect(await world.runRow(runId)).toMatchObject({
        status: 'completed',
        end_reason: null,
      });
      expect(
        world.audit.events.filter(e => e.eventId === 'run-approval-timeout'),
      ).toEqual([]);
    });
  });
});
