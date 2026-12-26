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

import type { ItemBody } from '../domain';
import { call, result } from '../domain/__testUtils__/items';
import { callTool, say, waitForAbort } from '../testing';
import { kit, sessionId } from './__testUtils__/kit';
import { readTool } from './__testUtils__/tools';
import { AdvanceRun } from './AdvanceRun';
import { emptyExtensions } from './ports/extensions';

describe('AdvanceRun: limits (H-05)', () => {
  const loopForever = Array.from({ length: 20 }, () => [
    callTool('m', 'catalog:get-entity'),
  ]);

  it('stops after the steps are used up', async () => {
    const t = await kit({
      script: loopForever,
      tools: [readTool],
      limits: { maxSteps: 3 },
    });
    const { outcome, events } = await t.execute();
    expect(outcome).toEqual({ status: 'completed', endReason: 'max_steps' });
    expect(events[events.length - 1]).toEqual({ type: 'run.ended', outcome });
    expect(t.model.inputs).toHaveLength(3);
    // The calls of the last step still have their results.
    expect((await t.kinds()).filter(k => k === 'tool_result')).toHaveLength(3);
  });

  it('counts the steps of earlier calls of the loop for the same run', async () => {
    const t = await kit({
      script: loopForever,
      tools: [readTool],
      limits: { maxSteps: 3 },
    });
    const { outcome } = await t.execute({
      stepsUsed: 2,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    });
    expect(outcome).toEqual({ status: 'completed', endReason: 'max_steps' });
    expect(t.model.inputs).toHaveLength(1);
  });

  it('stops when the tool calls are used up', async () => {
    const t = await kit({
      script: loopForever,
      tools: [readTool],
      limits: { maxToolCallsPerRun: 2 },
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'max_tool_calls',
    });
    expect(t.tools.executed).toHaveLength(2);
  });

  it('denies the calls of a step beyond the limit with "tool call limit" and does not run them (agreement 4)', async () => {
    const t = await kit({
      script: [
        [
          callTool('m1', 'catalog:get-entity'),
          callTool('m2', 'catalog:get-entity'),
          callTool('m3', 'catalog:get-entity'),
        ],
        [say('ok')],
      ],
      tools: [readTool],
      limits: { maxToolCallsPerRun: 2 },
    });
    const { outcome } = await t.execute();

    expect(t.tools.executed.map(c => c.callId)).toEqual(['call-1', 'call-2']);
    const results = (await t.read()).flatMap(i =>
      i.kind === 'tool_result' ? [i] : [],
    );
    expect(results.map(r => [r.callId, r.status])).toEqual([
      ['call-3', 'denied'],
      ['call-1', 'ok'],
      ['call-2', 'ok'],
    ]);
    expect(results[0].message).toBe('tool call limit');
    // The limit is reached, so the model is not called again.
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'max_tool_calls',
    });
    expect(t.model.inputs).toHaveLength(1);
  });

  it('counts the calls of earlier steps against the limit', async () => {
    const t = await kit({
      script: [
        [callTool('m1', 'catalog:get-entity')],
        [
          callTool('m2', 'catalog:get-entity'),
          callTool('m3', 'catalog:get-entity'),
        ],
        [say('ok')],
      ],
      tools: [readTool],
      limits: { maxToolCallsPerRun: 2 },
    });
    await t.execute();
    expect(t.tools.executed.map(c => c.callId)).toEqual(['call-1', 'call-2']);
    expect(
      (await t.read()).find(
        i => i.kind === 'tool_result' && i.callId === 'call-3',
      ),
    ).toMatchObject({
      status: 'denied',
      deniedReason: 'run_limit',
      message: 'tool call limit',
    });
  });

  it('stops when the working time is used up', async () => {
    const t = await kit({
      script: [
        () => {
          t.clock.advance(400);
          return [callTool('m1', 'catalog:get-entity')];
        },
        [say('never')],
      ],
      tools: [readTool],
      limits: { runTimeoutSeconds: 300 },
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
    expect(t.model.inputs).toHaveLength(1);
    expect(t.run.usage[t.run.usage.length - 1].elapsedSeconds).toBe(400);
  });

  it('adds the time of earlier calls of the loop, and not the time between them', async () => {
    const t = await kit({
      script: [[say('never')]],
      tools: [readTool],
      limits: { runTimeoutSeconds: 300 },
    });
    t.clock.advance(10_000);
    const { outcome } = await t.execute({
      stepsUsed: 1,
      toolCallsUsed: 0,
      elapsedSeconds: 300,
    });
    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
    expect(t.model.inputs).toHaveLength(0);
  });
});

describe('AdvanceRun: the working time inside a step', () => {
  it('ends a model call that is still running at the deadline as timeout, not as cancelled', async () => {
    const t = await kit({
      script: [waitForAbort],
      limits: { runTimeoutSeconds: 0.05 },
    });
    const { outcome, events } = await t.execute();
    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
    expect(events[events.length - 1]).toEqual({ type: 'run.ended', outcome });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('ends a tool that is still running at the deadline as timeout, and writes no result for it', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [
        {
          ...readTool,
          execute: (_call, { signal }) =>
            new Promise((_resolve, reject) =>
              signal.addEventListener('abort', () => reject(new Error('x'))),
            ),
        },
      ],
      limits: { runTimeoutSeconds: 0.05 },
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
    expect(await t.kinds()).toEqual(['user_message', 'tool_call']);
  });

  it('counts the time used before this call of the loop', async () => {
    const t = await kit({
      script: [waitForAbort],
      limits: { runTimeoutSeconds: 10 },
    });
    // 9.95 s are used: 0.05 s are left for the model call.
    const { outcome } = await t.execute({
      stepsUsed: 0,
      toolCallsUsed: 0,
      elapsedSeconds: 9.95,
    });
    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
  });

  it('still ends as cancelled when the user aborts before the deadline', async () => {
    const t = await kit({
      script: [waitForAbort],
      limits: { runTimeoutSeconds: 60 },
    });
    setTimeout(() => t.controller.abort(), 20);
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
  });
});

describe('AdvanceRun: the number of a step', () => {
  const afterTwoSteps = (): ItemBody[] => [
    { kind: 'user_message', text: 'q' },
    call('old-1', { step: 1 }),
    result('old-1'),
    call('old-2', { step: 2 }),
    result('old-2'),
  ];

  it('goes on after the newest step of the run in the log when the usage is behind', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [readTool],
      log: afterTwoSteps(),
    });
    // The usage says nothing was used: the backend crashed before it stored it.
    const { events } = await t.execute({
      stepsUsed: 0,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    });
    expect(
      events
        .filter(e => e.type === 'step.started')
        .map(e => (e as { step: number }).step),
    ).toEqual([3, 4]);
    const steps = (await t.read()).flatMap(i =>
      i.kind === 'tool_call' ? [i.step] : [],
    );
    expect(steps).toEqual([1, 2, 3]);
  });

  it('counts the steps of the log against the limit', async () => {
    const t = await kit({
      script: [[say('never')]],
      log: afterTwoSteps(),
      limits: { maxSteps: 2 },
    });
    const { outcome } = await t.execute({
      stepsUsed: 0,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    });
    expect(outcome).toEqual({ status: 'completed', endReason: 'max_steps' });
    expect(t.model.inputs).toHaveLength(0);
  });

  it('does not count the steps of another run', async () => {
    const t = await kit({
      script: [[say('ok')]],
      log: [{ kind: 'user_message', text: 'q' }],
      limits: { maxSteps: 2 },
    });
    const other = { runId: 'run-0', leaseOwner: 'backend-x' };
    t.items.grantLease(sessionId, other);
    await t.items.append(sessionId, afterTwoSteps().slice(1) as never, other);
    const { events } = await t.execute({
      stepsUsed: 0,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    });
    expect(events).toContainEqual({ type: 'step.started', step: 1 });
  });
});

describe('AdvanceRun: follow-ups of the review', () => {
  it('does not keep the process alive for the deadline timer', async () => {
    const timers: NodeJS.Timeout[] = [];
    const original = global.setTimeout;
    const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = original(...args);
      timers.push(timer);
      return timer;
    }) as never);
    try {
      const t = await kit({
        script: [[say('ok')]],
        limits: { runTimeoutSeconds: 60 },
      });
      // The host takes one event and drops the generator.
      const generator = new AdvanceRun({
        items: t.items,
        tools: t.tools,
        run: t.run,
        clock: t.clock,
        ids: t.ids,
        extensions: emptyExtensions(),
      }).execute(t.request());
      await generator.next();
      await generator.next();
      expect(timers.length).toBeGreaterThan(0);
      expect(timers.every(timer => !timer.hasRef())).toBe(true);
      await generator.return(undefined as never);
    } finally {
      spy.mockRestore();
    }
  });
});
