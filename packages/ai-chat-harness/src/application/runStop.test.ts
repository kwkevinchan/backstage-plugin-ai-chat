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
import { approve, call } from '../domain/__testUtils__/items';
import { callTool, say } from '../testing';
import { kit } from './__testUtils__/kit';
import { readTool, writeTool } from './__testUtils__/tools';

const approval = (callId: string, decision: 'allow' | 'deny' = 'allow') =>
  approve(callId, decision) as ItemBody;

describe('AdvanceRun: stopping (H-06)', () => {
  it('ends before the next step when the heartbeat says the user asked to stop', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [readTool],
    });
    t.run.cancelAtHeartbeat(2);
    const { outcome, events } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'cancelled' },
    });
    expect(t.model.inputs).toHaveLength(1);
    // The call of the first step was written and keeps no result: it did not run.
    expect(await t.kinds()).toEqual(['user_message', 'tool_call']);
    expect(t.tools.executed).toHaveLength(0);
  });

  it('keeps the results that are done', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [readTool],
    });
    t.run.cancelAtHeartbeat(3);
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(await t.kinds()).toEqual([
      'user_message',
      'tool_call',
      'tool_result',
    ]);
  });

  it('does not call the model when it is asked to stop at once', async () => {
    const t = await kit({ script: [[say('never')]] });
    t.run.cancelAtHeartbeat(1);
    expect((await t.execute()).outcome).toEqual({ status: 'cancelled' });
    expect(t.model.inputs).toHaveLength(0);
  });

  it('ends when the signal aborts while the model answers, and writes nothing of that step', async () => {
    const t = await kit({
      script: [
        () => {
          t.controller.abort();
          return [say('half')];
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('ends when the signal aborts while a tool runs, and writes no result for it', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [
        {
          ...readTool,
          execute: () => {
            t.controller.abort();
            throw new Error('aborted');
          },
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(await t.kinds()).toEqual(['user_message', 'tool_call']);
  });
});

describe('AdvanceRun: stopping between calls that are not read-only', () => {
  const twoApproved = (): ItemBody[] => [
    { kind: 'user_message', text: 'deploy both' },
    call('call-1', {
      policy: 'ask',
      readOnly: false,
      toolId: 'temporal:start-workflow',
      position: 0,
    }),
    call('call-2', {
      policy: 'ask',
      readOnly: false,
      toolId: 'temporal:start-workflow',
      position: 1,
    }),
    approval('call-1'),
    approval('call-2'),
  ];

  it('does not start the second call when the user asks to stop while the first one runs', async () => {
    const t = await kit({
      script: [[say('never')]],
      tools: [writeTool],
      log: twoApproved(),
    });
    // 1: the round of the loop, 2: before call-1, 3: before call-2.
    t.run.cancelAtHeartbeat(3);
    const { outcome, events } = await t.execute();

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(events[events.length - 1]).toEqual({ type: 'run.ended', outcome });
    expect(t.tools.executed.map(c => c.callId)).toEqual(['call-1']);
    const log = await t.read();
    expect(
      log
        .filter(i => i.kind === 'tool_started')
        .map(i => (i as { callId: string }).callId),
    ).toEqual(['call-1']);
    expect(t.model.inputs).toHaveLength(0);
  });

  it('asks before each call that is not read-only, and not before a read-only one', async () => {
    const t = await kit({
      script: [[say('ok')]],
      tools: [writeTool, readTool],
      log: [
        ...twoApproved(),
        call('call-3', { policy: 'allow', readOnly: true, position: 2 }),
      ],
    });
    await t.execute();
    // Three rounds (tools, model call, end) and one for each of the two calls
    // that are not read-only.
    expect(t.run.heartbeats).toBe(3 + 2);
  });

  it('does not run a call whose tool_started was written when the signal aborted after it', async () => {
    const t = await kit({
      script: [[say('never')]],
      tools: [writeTool],
      log: twoApproved(),
    });
    const original = t.items.append.bind(t.items);
    jest.spyOn(t.items, 'append').mockImplementation(async (s, d, f) => {
      const written = await original(s, d, f);
      if (d[0].kind === 'tool_started') t.controller.abort();
      return written;
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(t.tools.executed).toHaveLength(0);
    // Started and no result: a backend that takes over writes unknown.
    expect(await t.kinds()).toEqual([
      'user_message',
      'tool_call',
      'tool_call',
      'approval',
      'approval',
      'tool_started',
    ]);
  });
});

describe('AdvanceRun: follow-ups of the review', () => {
  it('does not write tool_started when the signal aborts while the heartbeat is asked', async () => {
    const t = await kit({
      script: [[say('never')]],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'deploy' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
        approval('call-1'),
      ],
    });
    const heartbeat = t.run.heartbeat.bind(t.run);
    let count = 0;
    jest.spyOn(t.run, 'heartbeat').mockImplementation(async f => {
      count += 1;
      const answer = await heartbeat(f);
      if (count === 2) t.controller.abort();
      return answer;
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(t.tools.executed).toHaveLength(0);
    expect(await t.kinds()).not.toContain('tool_started');
  });
});
