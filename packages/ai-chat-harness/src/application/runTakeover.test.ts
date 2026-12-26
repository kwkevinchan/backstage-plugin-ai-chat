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

import { LeaseLost, type ItemBody } from '../domain';
import { approve, call, result, started } from '../domain/__testUtils__/items';
import { say } from '../testing';
import { kit, fence, sessionId } from './__testUtils__/kit';
import { writeTool, toolMessages } from './__testUtils__/tools';

const approval = (callId: string, decision: 'allow' | 'deny' = 'allow') =>
  approve(callId, decision) as ItemBody;

describe('AdvanceRun: taking over after a crash (A-08, D-25)', () => {
  const crashed = (): ItemBody[] => [
    { kind: 'user_message', text: 'deploy it' },
    call('call-1', {
      policy: 'ask',
      readOnly: false,
      toolId: 'temporal:start-workflow',
    }),
    approval('call-1'),
    started('call-1'),
  ];

  it('does not run a call that started and has no result, and writes unknown', async () => {
    const t = await kit({
      script: [[say('I could not tell.')]],
      tools: [writeTool],
      log: crashed(),
    });
    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(0);
    const log = await t.read();
    expect(log.find(i => i.kind === 'tool_result')).toMatchObject({
      callId: 'call-1',
      status: 'unknown',
    });
    expect(log.filter(i => i.kind === 'tool_started')).toHaveLength(1);
    const [message] = toolMessages(t.model.inputs[0]);
    expect(JSON.parse(message.content)).toMatchObject({ status: 'unknown' });
  });

  it('writes unknown for the interrupted call only, and leaves the finished one as it is', async () => {
    const t = await kit({
      script: [[say('ok')]],
      tools: [writeTool],
      log: [
        { kind: 'user_message', text: 'deploy them' },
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
        started('call-1'),
        result('call-1', 'ok'),
        { kind: 'tool_started', callId: 'call-2' },
      ],
    });
    // call-1 has its result; call-2 started and has none.
    await t.execute();
    expect(t.tools.executed).toHaveLength(0);
    expect((await t.read()).filter(i => i.kind === 'tool_result')).toEqual([
      expect.objectContaining({ callId: 'call-1', status: 'ok' }),
      expect.objectContaining({ callId: 'call-2', status: 'unknown' }),
    ]);
  });
});

describe('AdvanceRun: the lease is lost while a tool runs', () => {
  it('throws LeaseLost, and the backend that takes over writes unknown and does not run the tool again', async () => {
    const t = await kit({
      script: [[say('I could not tell.')]],
      tools: [
        {
          ...writeTool,
          execute: () => {
            // Another backend took the run while the tool was running.
            t.items.grantLease(sessionId, {
              ...fence,
              leaseOwner: 'backend-b',
            });
            return { status: 'ok', output: {} };
          },
        },
      ],
      log: [
        { kind: 'user_message', text: 'deploy it' },
        call('call-1', {
          policy: 'ask',
          readOnly: false,
          toolId: 'temporal:start-workflow',
        }),
        approval('call-1'),
      ],
    });
    await expect(t.execute()).rejects.toBeInstanceOf(LeaseLost);
    expect(t.tools.executed).toHaveLength(1);
    expect((await t.kinds()).slice(-1)).toEqual(['tool_started']);

    const { outcome } = await t.execute(undefined, {
      ...fence,
      leaseOwner: 'backend-b',
    });
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect((await t.read()).find(i => i.kind === 'tool_result')).toMatchObject({
      callId: 'call-1',
      status: 'unknown',
    });
  });
});

describe('AdvanceRun: errors', () => {
  it('ends the run as failed when the model call fails, and keeps the log', async () => {
    const t = await kit({ script: [new Error('503 from the model')] });
    const { outcome, events } = await t.execute();
    // The text for the user is fixed; the text of the provider is the cause.
    expect(outcome).toEqual({
      status: 'failed',
      message: 'The model call failed.',
      cause: new Error('503 from the model'),
    });
    expect(JSON.stringify(events)).not.toContain('503');
    expect(events[events.length - 1]).toEqual({ type: 'run.ended', outcome });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('throws LeaseLost out of the loop, with no run.ended', async () => {
    const t = await kit({ script: [[say('x')]] });
    t.items.grantLease(sessionId, { ...fence, leaseOwner: 'backend-b' });
    await expect(t.execute()).rejects.toBeInstanceOf(LeaseLost);
  });
});
