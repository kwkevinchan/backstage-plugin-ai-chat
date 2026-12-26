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

import { callTool, say } from '../testing';
import { kit } from './__testUtils__/kit';
import { readTool, writeTool, toolMessages } from './__testUtils__/tools';
import { UPDATE_PLAN_TOOL_ID } from './builtInToolIds';

describe('AdvanceRun: read-only tools', () => {
  it('runs the tool at once and shows the model the result', async () => {
    const t = await kit({
      script: [
        [callTool('m1', 'catalog:get-entity', { entityRef: 'component:a' })],
        [say('It is service-a.')],
      ],
      tools: [readTool],
    });
    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect(t.tools.executed[0]).toMatchObject({
      toolId: 'catalog:get-entity',
      input: { entityRef: 'component:a' },
    });
    const log = await t.read();
    expect(log.map(i => i.kind)).toEqual([
      'user_message',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
    expect(log[1]).toMatchObject({
      policy: 'allow',
      readOnly: true,
      step: 1,
      position: 0,
    });
    expect(log[2]).toMatchObject({
      status: 'ok',
      output: { name: 'service-a' },
    });
    const [message] = toolMessages(t.model.inputs[1]);
    expect(JSON.parse(message.content)).toMatchObject({
      status: 'ok',
      output: { name: 'service-a' },
    });
  });

  it('writes no tool_started for a read-only tool', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [readTool],
    });
    await t.execute();
    expect(await t.kinds()).not.toContain('tool_started');
  });

  it('turns an exception of the tool into an error result and goes on', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('sorry')]],
      tools: [
        {
          ...readTool,
          execute: () => {
            throw new Error('backend down');
          },
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect((await t.read())[2]).toMatchObject({
      kind: 'tool_result',
      status: 'error',
      message: 'backend down',
    });
  });

  it('writes the result a tool gives with its status, truncation and message', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [
        {
          ...readTool,
          execute: () => ({
            status: 'timeout',
            truncated: true,
            message: 'too slow',
          }),
        },
      ],
    });
    await t.execute();
    expect((await t.read())[2]).toMatchObject({
      status: 'timeout',
      truncated: true,
      message: 'too slow',
    });
  });

  it('runs the calls of one step in the order of their position', async () => {
    const order: string[] = [];
    const t = await kit({
      script: [
        [
          callTool('m1', 'catalog:get-entity', { n: 1 }),
          callTool('m2', 'catalog:get-entity', { n: 2 }),
          callTool('m3', 'catalog:get-entity', { n: 3 }),
        ],
        [say('ok')],
      ],
      tools: [
        {
          ...readTool,
          execute: c => {
            order.push(String(c.input.n));
            return { status: 'ok', output: {} };
          },
        },
      ],
    });
    await t.execute();
    expect(order).toEqual(['1', '2', '3']);
    const results = (await t.read()).flatMap(i =>
      i.kind === 'tool_result' ? [i.callId] : [],
    );
    expect(results).toEqual(['call-1', 'call-2', 'call-3']);
  });
});

describe('AdvanceRun: a call that is refused when it is written', () => {
  it('answers input that fails the schema with invalid, asks for no approval, and tells the model (T-05)', async () => {
    const t = await kit({
      script: [
        [callTool('m1', 'temporal:start-workflow', { id: 5 })],
        [say('I will fix the input.')],
      ],
      tools: [
        {
          ...writeTool,
          validate: () => ({ valid: false, message: 'id must be a string' }),
        },
      ],
    });
    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(0);
    const log = await t.read();
    expect(log.map(i => i.kind)).toEqual([
      'user_message',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
    expect(log[2]).toMatchObject({
      status: 'invalid',
      message: 'id must be a string',
    });
    const [message] = toolMessages(t.model.inputs[1]);
    expect(JSON.parse(message.content)).toMatchObject({
      status: 'invalid',
      message: 'id must be a string',
    });
  });

  it('validates the input the model gave', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity', { a: 1 })], [say('ok')]],
      tools: [readTool],
    });
    await t.execute();
    expect(t.tools.validated).toEqual([
      { toolId: 'catalog:get-entity', input: { a: 1 } },
    ]);
  });

  it.each<[string, unknown, string]>([
    ['a string', 'text', 'The input must be a JSON object.'],
    ['an array', [1], 'The input must be a JSON object.'],
    ['null', null, 'The input must be a JSON object.'],
  ])('answers input that is %s with invalid', async (_name, input, message) => {
    const t = await kit({
      script: [
        [callTool('m1', 'catalog:get-entity', input as never)],
        [say('ok')],
      ],
      tools: [readTool],
    });
    await t.execute();
    expect(t.tools.validated).toHaveLength(0);
    const log = await t.read();
    expect(log[1]).toMatchObject({ kind: 'tool_call', input: {} });
    expect(log[2]).toMatchObject({ status: 'invalid', message });
  });

  it('answers an unknown tool with invalid', async () => {
    const t = await kit({
      script: [[callTool('m1', 'nothing:here')], [say('ok')]],
      tools: [readTool],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect((await t.read())[2]).toMatchObject({
      status: 'invalid',
      message: 'Unknown tool: nothing:here',
    });
  });

  it('does not offer a tool the policy denies, and denies a call of it (agreement 2)', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [readTool],
      policy: { byTool: { 'catalog:get-entity': 'deny' } },
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.model.inputs[0].tools.map(x => x.id)).toEqual([
      UPDATE_PLAN_TOOL_ID,
    ]);
    expect(t.tools.executed).toHaveLength(0);
    expect((await t.read())[2]).toMatchObject({
      status: 'denied',
      deniedReason: 'policy',
    });
  });

  it('offers the other tools to the model', async () => {
    const t = await kit({
      script: [[say('ok')]],
      tools: [readTool, writeTool],
      policy: { byTool: { 'catalog:get-entity': 'deny' } },
    });
    await t.execute();
    expect(t.model.inputs[0].tools.map(x => x.id)).toEqual([
      'temporal:start-workflow',
      UPDATE_PLAN_TOOL_ID,
    ]);
  });
});

describe('AdvanceRun: a call that cannot be checked', () => {
  it('writes an invalid result when the validation throws, and the run goes on', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [
        {
          ...readTool,
          validate: () => {
            throw new Error('schema service down');
          },
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(0);
    expect((await t.read())[2]).toMatchObject({
      status: 'invalid',
      message: 'The input could not be checked.',
    });
  });

  it('writes nothing when the signal aborts while the input is checked', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [
        {
          ...readTool,
          validate: () => {
            t.controller.abort();
            return { valid: true };
          },
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(await t.kinds()).toEqual(['user_message']);
  });
});

describe('AdvanceRun: tools that give no result', () => {
  it('writes an error result when the tool gives nothing, and does not run it again', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [{ ...readTool, execute: () => undefined as never }],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect((await t.read())[2]).toMatchObject({
      kind: 'tool_result',
      status: 'error',
      message: 'The tool gave no result.',
    });
  });

  it('leaves the call alone when the tool gives nothing because the signal aborted', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [
        {
          ...readTool,
          execute: () => {
            t.controller.abort();
            return undefined as never;
          },
        },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(await t.kinds()).toEqual(['user_message', 'tool_call']);
  });
});

describe('AdvanceRun: follow-ups of the review', () => {
  it('treats an array from a tool as no result', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('ok')]],
      tools: [{ ...readTool, execute: () => [] as never }],
    });
    await t.execute();
    expect((await t.read())[2]).toMatchObject({
      status: 'error',
      message: 'The tool gave no result.',
    });
    expect((await t.read())[2]).not.toHaveProperty('output');
  });
});
