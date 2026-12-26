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
import { kit, sessionId } from '../testing/fixture';
import { readTool, toolMessages } from '../testing/toolFixtures';

describe('AdvanceRun: an answer', () => {
  it('reports the run, the step and the text in order, and writes one agent_message', async () => {
    const t = await kit({ script: [[say('Hel'), say('lo')]] });
    const { events, outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    expect(events.map(e => e.type)).toEqual([
      'run.started',
      'step.started',
      'item.started',
      'item.delta',
      'item.delta',
      'item.completed',
      'step.ended',
      'run.ended',
    ]);
    expect(events[0]).toEqual({ type: 'run.started', runId: 'run-1' });
    expect(events[1]).toEqual({ type: 'step.started', step: 1 });
    const draft = events[2] as { draftId: string; kind: string };
    expect(draft.kind).toBe('agent_message');
    expect(events.slice(3, 5)).toEqual([
      { type: 'item.delta', draftId: draft.draftId, text: 'Hel' },
      { type: 'item.delta', draftId: draft.draftId, text: 'lo' },
    ]);
    expect(events[5]).toMatchObject({
      type: 'item.completed',
      draftId: draft.draftId,
      item: { kind: 'agent_message', text: 'Hello', seq: 2 },
    });
    expect(events[7]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    expect(await t.kinds()).toEqual(['user_message', 'agent_message']);
  });

  it('sends the user message and the system prompt to the model', async () => {
    const t = await kit({ script: [[say('ok')]] });
    await t.execute();
    expect(t.model.inputs).toHaveLength(1);
    expect(t.model.inputs[0].messages).toEqual([
      { role: 'user', content: 'question' },
    ]);
    expect(t.model.inputs[0].system).toContain('You are a helpful agent.');
  });

  it('does not call the model when the log already ends with the answer', async () => {
    const t = await kit({
      script: [],
      log: [
        { kind: 'user_message', text: 'q' },
        { kind: 'agent_message', text: 'a' },
      ],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    expect(t.model.inputs).toHaveLength(0);
  });

  it('records the usage after the run', async () => {
    const t = await kit({ script: [[say('ok')]] });
    await t.execute();
    expect(t.run.usage[t.run.usage.length - 1]).toEqual({
      stepsUsed: 1,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    });
  });
});

describe('AdvanceRun: events and the log (A-03)', () => {
  it('writes every item.completed to the log, in order, and nothing of the deltas', async () => {
    const t = await kit({
      script: [
        [say('Let me '), say('check.'), callTool('m1', 'catalog:get-entity')],
        [say('Done.')],
      ],
      tools: [readTool],
    });
    const { events } = await t.execute();
    const log = await t.read();

    const completed = events.flatMap(e =>
      e.type === 'item.completed' ? [e.item] : [],
    );
    // The user message was written before the run; everything after it is
    // reported exactly once.
    expect(completed).toEqual(log.slice(1));
    const deltas = events.filter(e => e.type === 'item.delta');
    expect(deltas.length).toBeGreaterThan(0);
    expect(log.map(i => i.kind)).toEqual([
      'user_message',
      'agent_message',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
    // The partial text is not an item of its own.
    expect(log.filter(i => i.kind === 'agent_message')).toHaveLength(2);
  });

  it('reports the items of a step before step.ended, and the results after it', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('Done.')]],
      tools: [readTool],
    });
    const { events } = await t.execute();
    const order = events.map(e =>
      e.type === 'item.completed' ? `completed:${e.item.kind}` : e.type,
    );
    expect(order).toEqual([
      'run.started',
      'step.started',
      'item.started',
      'completed:tool_call',
      'step.ended',
      'completed:tool_result',
      'step.started',
      'item.started',
      'item.delta',
      'completed:agent_message',
      'step.ended',
      'run.ended',
    ]);
  });
});

describe('AdvanceRun: the items of a step (agreement 3)', () => {
  it('writes the text and the calls of a step in one append, text first', async () => {
    const t = await kit({
      script: [
        [
          say('I will look.'),
          callTool('m1', 'catalog:get-entity'),
          callTool('m2', 'catalog:get-entity'),
        ],
        [say('done')],
      ],
      tools: [readTool],
    });
    const append = jest.spyOn(t.items, 'append');
    await t.execute();
    const first = append.mock.calls[0][1].map(draft => draft.kind);
    expect(first).toEqual(['agent_message', 'tool_call', 'tool_call']);
    const log = await t.read();
    expect(log.slice(1, 4).map(i => i.seq)).toEqual([2, 3, 4]);
  });

  it('does not write an agent_message for a blank answer', async () => {
    const t = await kit({
      script: [
        [say('  '), say('\n'), callTool('m1', 'catalog:get-entity')],
        [say('ok')],
      ],
      tools: [readTool],
    });
    const { events } = await t.execute();
    const log = await t.read();
    expect(log.map(i => i.kind)).toEqual([
      'user_message',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
    // Blank text is not even reported as an item.
    expect(
      events.filter(
        e => e.type === 'item.started' && e.kind === 'agent_message',
      ),
    ).toHaveLength(1);
  });

  it('keeps leading blank text in the message once there is real text', async () => {
    const t = await kit({ script: [[say(' '), say('hi')]] });
    const { events } = await t.execute();
    expect(events.filter(e => e.type === 'item.delta')).toEqual([
      expect.objectContaining({ text: ' hi' }),
    ]);
    expect((await t.read())[1]).toMatchObject({ text: ' hi' });
  });

  it('fails the run for an answer with no text and no call, and writes nothing', async () => {
    const t = await kit({ script: [[say('')]] });
    const { outcome, events } = await t.execute();
    expect(outcome).toEqual({
      status: 'failed',
      message: 'The model gave no answer.',
      reason: 'empty',
    });
    expect(events[events.length - 1]).toEqual({ type: 'run.ended', outcome });
    expect(await t.kinds()).toEqual(['user_message']);
  });
});

describe('AdvanceRun: call ids (agreement 1)', () => {
  it('gives each call an id of its own, not the id of the model, and maps it back', async () => {
    const t = await kit({
      script: [[callTool('call_0', 'catalog:get-entity')], [say('ok')]],
      tools: [readTool],
    });
    const { events } = await t.execute();
    const log = await t.read();
    const toolCall = log.find(i => i.kind === 'tool_call');
    if (toolCall?.kind !== 'tool_call') throw new Error('no tool_call');

    expect(toolCall.callId).not.toBe('call_0');
    expect(toolCall.callId).toMatch(/^call-\d+$/);
    // The draft id is the call id of the log; the id of the model is a field.
    expect(events).toContainEqual({
      type: 'item.started',
      draftId: toolCall.callId,
      kind: 'tool_call',
      modelCallId: 'call_0',
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'item.completed',
        draftId: toolCall.callId,
        item: expect.objectContaining({ callId: toolCall.callId }),
      }),
    );
    // The model sees the call id of the log, in the call and in its answer.
    const second = t.model.inputs[1];
    const assistant = second.messages.find(m => m.role === 'assistant');
    expect(assistant).toMatchObject({
      toolCalls: [{ callId: toolCall.callId }],
    });
    expect(toolMessages(second).map(m => m.callId)).toEqual([toolCall.callId]);
  });

  it('survives a model that reuses its call ids in every step', async () => {
    const t = await kit({
      script: [
        [callTool('call_0', 'catalog:get-entity')],
        [callTool('call_0', 'catalog:get-entity')],
        [say('ok')],
      ],
      tools: [readTool],
    });
    const { outcome } = await t.execute();
    expect(outcome).toEqual({ status: 'completed' });
    const ids = (await t.read()).flatMap(i =>
      i.kind === 'tool_call' ? [i.callId] : [],
    );
    expect(new Set(ids).size).toBe(2);
  });

  it('takes the call ids from the IdGenerator', async () => {
    const t = await kit({
      script: [
        [
          callTool('x', 'catalog:get-entity'),
          callTool('y', 'catalog:get-entity'),
        ],
        [say('ok')],
      ],
      tools: [readTool],
    });
    await t.execute();
    const ids = (await t.read()).flatMap(i =>
      i.kind === 'tool_call' ? [i.callId] : [],
    );
    // One id went to the draft of the text (none here), the others to calls.
    expect(ids).toEqual(['call-1', 'call-2']);
  });
});

describe('AdvanceRun: ids of the drafts', () => {
  it('gives two calls of one answer with the same model id different draft ids', async () => {
    const t = await kit({
      script: [
        [
          callTool('same', 'catalog:get-entity'),
          callTool('same', 'catalog:get-entity'),
        ],
        [say('ok')],
      ],
      tools: [readTool],
    });
    const { events } = await t.execute();
    const toolStarts = events.flatMap(e =>
      e.type === 'item.started' && e.kind === 'tool_call' ? [e] : [],
    );
    expect(toolStarts.map(e => e.modelCallId)).toEqual(['same', 'same']);
    expect(new Set(toolStarts.map(e => e.draftId)).size).toBe(2);
    const completed = events.flatMap(e =>
      e.type === 'item.completed' && e.item.kind === 'tool_call' ? [e] : [],
    );
    expect(completed.map(e => e.draftId)).toEqual(
      toolStarts.map(e => e.draftId),
    );
  });
});

it('uses the session of the context for every write', async () => {
  const t = await kit({ script: [[say('ok')]] });
  await t.execute();
  expect((await t.read()).every(i => i.sessionId === sessionId)).toBe(true);
});
