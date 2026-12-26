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
import { approve, call, started, tool } from '../domain/__testUtils__/items';
import { callTool, say, type FakeTool } from '../testing';
import { kit } from './__testUtils__/kit';
import { readTool, writeTool, toolMessages } from './__testUtils__/tools';
import type { HarnessEvent } from './events';
import { emptyExtensions } from './ports/extensions';
import { executeTools } from './steps/executeTools';

const approval = (callId: string, decision: 'allow' | 'deny' = 'allow') =>
  approve(callId, decision) as ItemBody;

describe('AdvanceRun: tools that need approval', () => {
  const script = [
    [
      say('I will start it.'),
      callTool('m1', 'temporal:start-workflow', { id: 'w1' }),
    ],
    [say('Started.')],
  ];

  it('waits, and runs the tool once after the approval', async () => {
    const t = await kit({ script, tools: [writeTool] });
    const first = await t.execute();

    expect(first.outcome).toMatchObject({
      status: 'waiting_approval',
      pending: [{ toolId: 'temporal:start-workflow', callId: 'call-2' }],
    });
    expect(first.events[first.events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: first.outcome,
    });
    expect(t.tools.executed).toHaveLength(0);
    expect(await t.kinds()).toEqual([
      'user_message',
      'agent_message',
      'tool_call',
    ]);

    await t.append(approval('call-2'));
    const second = await t.execute();
    expect(second.outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect(await t.kinds()).toEqual([
      'user_message',
      'agent_message',
      'tool_call',
      'approval',
      'tool_started',
      'tool_result',
      'agent_message',
    ]);

    // Another call of the loop does nothing more.
    const third = await t.execute();
    expect(third.outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect(t.model.inputs).toHaveLength(2);
  });

  it('writes tool_started before the tool runs and the result after it (D-25)', async () => {
    const seen: string[][] = [];
    const t = await kit({
      script,
      tools: [
        {
          ...writeTool,
          execute: async () => {
            seen.push(await t.kinds());
            return { status: 'ok', output: {} };
          },
        },
      ],
    });
    await t.execute();
    await t.append(approval('call-2'));
    await t.execute();
    expect(seen).toHaveLength(1);
    expect(seen[0][seen[0].length - 1]).toBe('tool_started');
    expect(seen[0]).not.toContain('tool_result');
  });

  it('asks for a tool that is not read-only even when the settings say allow (agreement 2)', async () => {
    const t = await kit({
      script,
      tools: [writeTool],
      policy: { byTool: { 'temporal:start-workflow': 'allow' } },
    });
    const { outcome } = await t.execute();
    expect(outcome.status).toBe('waiting_approval');
    expect((await t.read())[2]).toMatchObject({
      policy: 'ask',
      readOnly: false,
    });
    expect(t.tools.executed).toHaveLength(0);
  });

  it('asks for a read-only tool that the settings say ask for, and for one that sends data out', async () => {
    const egress: FakeTool = {
      descriptor: tool({ id: 'web:fetch', readOnly: true, egress: true }),
    };
    const t = await kit({
      script: [
        [callTool('m1', 'catalog:get-entity'), callTool('m2', 'web:fetch')],
      ],
      tools: [readTool, egress],
      policy: { byTool: { 'catalog:get-entity': 'ask' } },
    });
    const { outcome } = await t.execute();
    expect(outcome).toMatchObject({
      status: 'waiting_approval',
      pending: [{ toolId: 'catalog:get-entity' }, { toolId: 'web:fetch' }],
    });
    expect(
      (await t.read())
        .filter(i => i.kind === 'tool_call')
        .map(i => (i as { policy: string }).policy),
    ).toEqual(['ask', 'ask']);
  });

  it('records a read-only tool with the policy allow', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [readTool],
    });
    await t.execute();
    expect((await t.read())[1]).toMatchObject({
      policy: 'allow',
      readOnly: true,
    });
  });

  describe('two calls that need approval (P-04)', () => {
    const twoCalls = [
      [
        callTool('m1', 'temporal:start-workflow', { id: 'w1' }),
        callTool('m2', 'temporal:start-workflow', { id: 'w2' }),
      ],
      [say('Both started.')],
    ];

    it('stays waiting when only one is decided, and runs nothing', async () => {
      const t = await kit({ script: twoCalls, tools: [writeTool] });
      await t.execute();
      await t.append(approval('call-1'));
      const { outcome } = await t.execute();
      expect(outcome).toMatchObject({
        status: 'waiting_approval',
        pending: [{ callId: 'call-2' }],
      });
      expect(t.tools.executed).toHaveLength(0);
    });

    it('runs the allowed ones in order once every call is decided', async () => {
      const t = await kit({ script: twoCalls, tools: [writeTool] });
      await t.execute();
      await t.append(approval('call-2', 'allow'));
      await t.execute();
      await t.append(approval('call-1', 'allow'));
      const { outcome } = await t.execute();
      expect(outcome).toEqual({ status: 'completed' });
      expect(t.tools.executed.map(c => c.callId)).toEqual(['call-1', 'call-2']);
    });
  });

  describe('a denied call', () => {
    it('writes a denied result, does not run the tool, and the model gets it', async () => {
      const t = await kit({ script, tools: [writeTool] });
      await t.execute();
      await t.append(approval('call-2', 'deny'));
      const { outcome } = await t.execute();

      expect(outcome).toEqual({ status: 'completed' });
      expect(t.tools.executed).toHaveLength(0);
      const log = await t.read();
      expect(log.map(i => i.kind)).not.toContain('tool_started');
      expect(log.find(i => i.kind === 'tool_result')).toMatchObject({
        callId: 'call-2',
        status: 'denied',
        deniedReason: 'user',
      });
      const [message] = toolMessages(t.model.inputs[1]);
      expect(JSON.parse(message.content)).toMatchObject({ status: 'denied' });
    });

    it('denies one and runs the other', async () => {
      const t = await kit({
        script: [
          [
            callTool('m1', 'temporal:start-workflow', { id: 'w1' }),
            callTool('m2', 'temporal:start-workflow', { id: 'w2' }),
          ],
          [say('ok')],
        ],
        tools: [writeTool],
      });
      await t.execute();
      await t.append(approval('call-1', 'deny'), approval('call-2', 'allow'));
      await t.execute();
      expect(t.tools.executed.map(c => c.callId)).toEqual(['call-2']);
    });
  });
});

describe('AdvanceRun: a tool that sends data out', () => {
  it('does not run a read-only tool that sends data out when the user denies it', async () => {
    const egress: FakeTool = {
      descriptor: tool({ id: 'web:fetch', readOnly: true, egress: true }),
    };
    const t = await kit({
      script: [[callTool('m1', 'web:fetch')], [say('ok')]],
      tools: [egress],
    });
    const first = await t.execute();
    expect(first.outcome).toMatchObject({ status: 'waiting_approval' });
    await t.append(approval('call-1', 'deny'));
    const second = await t.execute();
    expect(second.outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(0);
    expect((await t.read()).find(i => i.kind === 'tool_result')).toMatchObject({
      callId: 'call-1',
      status: 'denied',
    });
  });
});

describe('executeTools: agreement 5', () => {
  const run = async (
    t: Awaited<ReturnType<typeof kit>>,
    action: Parameters<typeof executeTools>[3],
  ) => {
    const items = await t.read();
    const generator = executeTools(
      {
        items: t.items,
        tools: t.tools,
        run: t.run,
        clock: t.clock,
        ids: t.ids,
        extensions: emptyExtensions(),
      },
      t.request(),
      items,
      action,
    );
    const events: HarnessEvent[] = [];
    for await (const event of generator) events.push(event);
    return events;
  };
  const callsOf = async (t: Awaited<ReturnType<typeof kit>>) =>
    (await t.read()).flatMap(i => (i.kind === 'tool_call' ? [i] : []));

  it('runs a call only when the decision is allow: not one with no decision', async () => {
    const t = await kit({
      script: [],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'q' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
      ],
    });
    const events = await run(t, { calls: await callsOf(t), interrupted: [] });
    expect(t.tools.executed).toHaveLength(0);
    expect(events).toEqual([]);
    expect(await t.kinds()).toEqual(['user_message', 'tool_call']);
  });

  it('throws for a decision that is neither allow nor deny, and runs nothing', async () => {
    const t = await kit({
      script: [],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'q' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
        { ...approval('call-1'), decision: 'maybe' } as never,
      ],
    });
    await expect(
      run(t, { calls: await callsOf(t), interrupted: [] }),
    ).rejects.toThrow('not allow or deny');
    expect(t.tools.executed).toHaveLength(0);
  });

  it('does not run a denied call', async () => {
    const t = await kit({
      script: [],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'q' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
        approval('call-1', 'deny'),
      ],
    });
    await run(t, { calls: await callsOf(t), interrupted: [] });
    expect(t.tools.executed).toHaveLength(0);
    expect((await t.read())[3]).toMatchObject({ status: 'denied' });
  });

  it('does not run an interrupted call and writes unknown', async () => {
    const t = await kit({
      script: [],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'q' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
        approval('call-1'),
        started('call-1'),
      ],
    });
    const calls = await callsOf(t);
    const events = await run(t, { calls: [], interrupted: calls });
    expect(t.tools.executed).toHaveLength(0);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'item.completed',
        item: expect.objectContaining({
          kind: 'tool_result',
          status: 'unknown',
        }),
      }),
    ]);
  });

  it('writes tool_started for a tool that is not read-only, and only for it', async () => {
    const t = await kit({
      script: [],
      tools: [writeTool, readTool],
      log: [
        { kind: 'user_message', text: 'q' },
        call('call-1', {
          policy: 'allow',
          readOnly: true,
          toolId: 'catalog:get-entity',
          position: 0,
        }),
        call('call-2', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
          position: 1,
        }),
        approval('call-2'),
      ],
    });
    await run(t, { calls: await callsOf(t), interrupted: [] });
    expect(await t.kinds()).toEqual([
      'user_message',
      'tool_call',
      'tool_call',
      'approval',
      'tool_result',
      'tool_started',
      'tool_result',
    ]);
    expect(t.tools.executed.map(c => c.callId)).toEqual(['call-1', 'call-2']);
  });
});
