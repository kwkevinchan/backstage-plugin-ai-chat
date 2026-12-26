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

import type { RunOutcome } from './events';
import type { ModelChunk, ModelClient } from './ports/ModelClient';
import { AdvanceRun } from './AdvanceRun';
import { emptyExtensions } from './ports/extensions';
import { tool } from '../domain/__testUtils__/items';
import {
  FakeClock,
  FakeRunControl,
  FakeToolGateway,
  InMemoryItemLog,
  SequentialIdGenerator,
  callTool,
  say,
  think,
} from '../testing';
import type { FakeTool } from '../testing';
import { kit } from './__testUtils__/kit';

const CUT_OFF = 'The answer was cut off, so this call did not run.';

const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:get-entity', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};
const writeTool: FakeTool = {
  descriptor: tool({ id: 'temporal:start-workflow', readOnly: false }),
  execute: () => ({ status: 'ok', output: { started: true } }),
};

const finish = (
  reason: 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'other',
): ModelChunk => ({ type: 'finish', reason });

describe('a model finish', () => {
  it('saves text and runs a tool when the client emits no finish chunk', async () => {
    const t = await kit({
      script: [
        [say('Hello'), callTool('m1', 'catalog:get-entity', { name: 'a' })],
        [say('Done.')],
      ],
      tools: [readTool],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed).toHaveLength(1);
    expect(t.tools.validated).toHaveLength(1);
    expect(await t.kinds()).toEqual([
      'user_message',
      'agent_message',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
    expect(t.observed.modelCalls[0]).toMatchObject({ outcome: 'ok' });
    expect(t.observed.modelCalls[0].finishReason).toBeUndefined();
  });

  it('keeps text cut off by the output limit and does not call the model again', async () => {
    const t = await kit({
      script: [[say('Partial answer.'), finish('length')], [say('more')]],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'output_limit',
    });
    expect(t.model.inputs).toHaveLength(1);
    expect(await t.kinds()).toEqual(['user_message', 'agent_message']);
    const text = (await t.read()).find(item => item.kind === 'agent_message');
    expect(text).toMatchObject({ text: 'Partial answer.' });
    expect(t.observed.modelCalls[0]).toMatchObject({
      outcome: 'truncated',
      finishReason: 'length',
    });
  });

  it('keeps text filtered by the model and ends as content_filter', async () => {
    const t = await kit({
      script: [[say('Some of it.'), finish('content_filter')]],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'content_filter',
    });
    expect(t.observed.modelCalls[0]).toMatchObject({
      outcome: 'truncated',
      finishReason: 'content_filter',
    });
  });

  it('does not run or approve tool calls from an answer cut off by length', async () => {
    const t = await kit({
      script: [
        [
          say('Before the cut.'),
          callTool('m1', 'catalog:get-entity', { name: 'a' }),
          callTool('m2', 'temporal:start-workflow', { name: 'b' }),
          finish('length'),
        ],
        [say('should not run')],
      ],
      tools: [readTool, writeTool],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'output_limit',
    });
    expect(t.tools.executed).toEqual([]);
    expect(t.tools.validated).toEqual([]);
    expect(t.model.inputs).toHaveLength(1);
    const log = await t.read();
    expect(log.map(item => item.kind)).toEqual([
      'user_message',
      'agent_message',
      'tool_call',
      'tool_call',
      'tool_result',
      'tool_result',
    ]);
    const results = log.filter(item => item.kind === 'tool_result');
    expect(results).toEqual([
      expect.objectContaining({ status: 'invalid', message: CUT_OFF }),
      expect.objectContaining({ status: 'invalid', message: CUT_OFF }),
    ]);
  });

  it('does not run tool calls from an answer cut off by a content filter', async () => {
    const t = await kit({
      script: [
        [
          callTool('m1', 'catalog:get-entity', { name: 'a' }),
          finish('content_filter'),
        ],
      ],
      tools: [readTool],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'content_filter',
    });
    expect(t.tools.executed).toEqual([]);
    const result = (await t.read()).find(item => item.kind === 'tool_result');
    expect(result).toMatchObject({ status: 'invalid', message: CUT_OFF });
  });

  it('fails an output limit that produced nothing to keep', async () => {
    const t = await kit({
      script: [[think('only reasoning'), finish('length')]],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'failed',
      message: 'The model reached its output limit before it gave an answer.',
      reason: 'output_limit',
    });
    expect(await t.kinds()).toEqual(['user_message']);
    expect(t.observed.modelCalls[0]).toMatchObject({
      outcome: 'failed',
      finishReason: 'length',
    });
  });

  it('fails a content filter that produced nothing to keep', async () => {
    const t = await kit({ script: [[finish('content_filter')]] });
    const { outcome } = await t.execute();
    expect(outcome).toMatchObject({
      status: 'failed',
      reason: 'content_filter',
      message: 'The model refused, or the model server filtered the answer.',
    });
  });

  it('still fails an empty stop the same way, with reason empty', async () => {
    const t = await kit({ script: [[finish('stop')]] });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({
      status: 'failed',
      message: 'The model gave no answer.',
      reason: 'empty',
    });
    expect(t.observed.modelCalls[0].outcome).toBe('empty');
  });

  it('does not save text that was streamed before the call failed', async () => {
    const error = new Error('reset SECRET-PARTIAL');
    (error as { reason?: string }).reason = 'interrupted';
    const model: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream() {
        yield { type: 'text', text: 'partial SECRET-PARTIAL' };
        throw error;
      },
    };
    const { outcome, kinds, log } = await runModel(model);
    expect(outcome).toMatchObject({
      status: 'failed',
      reason: 'interrupted',
      message:
        'The connection to the model server ended before the answer was complete.',
    });
    expect(kinds).toEqual(['user_message']);
    expect(JSON.stringify(log)).not.toContain('SECRET-PARTIAL');
  });

  it('keeps a plain error as a failure with no reason', async () => {
    const t = await kit({ script: [new Error('boom')] });
    const { outcome } = await t.execute();
    expect(outcome).toMatchObject({
      status: 'failed',
      message: 'The model call failed.',
    });
    expect(outcome).not.toHaveProperty('reason');
  });

  it('ignores a reason that is not one of the fixed values', async () => {
    const error = new Error('boom');
    (error as { reason?: string }).reason = 'not-a-reason';
    const t = await kit({ script: [error] });
    const { outcome } = await t.execute();
    expect(outcome).toMatchObject({
      status: 'failed',
      message: 'The model call failed.',
    });
    expect(outcome).not.toHaveProperty('reason');
  });
});

/** One step of the loop with a client the scripted model cannot express. */
async function runModel(model: ModelClient): Promise<{
  outcome: RunOutcome;
  kinds: string[];
  log: unknown[];
}> {
  const clock = new FakeClock();
  const items = new InMemoryItemLog({ clock });
  const fence = { runId: 'run-1', leaseOwner: 'backend-a' };
  items.grantLease('session-1', fence);
  await items.append(
    'session-1',
    [{ kind: 'user_message', text: 'question' }],
    fence,
  );
  const loop = new AdvanceRun({
    items,
    tools: new FakeToolGateway([]),
    run: new FakeRunControl(),
    clock,
    ids: new SequentialIdGenerator('call'),
    extensions: emptyExtensions(),
  });
  const generator = loop.execute({
    agent: { id: 'default', systemPrompt: 'You are a helpful agent.' },
    model,
    limits: {
      maxSteps: 10,
      maxToolCallsPerRun: 30,
      runTimeoutSeconds: 300,
      maxToolCallsPerStep: 8,
      readConcurrency: 4,
      toolTimeoutSeconds: 60,
    },
    budget: { tokenBudget: 24000, keepRecentSteps: 6 },
    policy: {},
    fence,
    ctx: {
      sessionId: 'session-1',
      runId: 'run-1',
      principal: { user: 'user:a' },
    },
    signal: new AbortController().signal,
    usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
  });
  let outcome: RunOutcome | undefined;
  for (;;) {
    const next = await generator.next();
    if (next.done) {
      outcome = next.value;
      break;
    }
  }
  const log = await items.read('session-1');
  return {
    outcome: outcome!,
    kinds: log.map(item => item.kind),
    log,
  };
}
