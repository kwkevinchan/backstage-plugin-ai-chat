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

import { LeaseLost, modelInputOfRecord, type ItemBody } from '../domain';
import { SUMMARY_PROMPT } from '../domain/modelInput';
import {
  agentSays,
  call,
  result,
  tool,
  user,
} from '../domain/__testUtils__/items';
import { callTool, say, think } from '../testing';
import type { FakeTool } from '../testing';
import { kit, sessionId } from './__testUtils__/kit';
import type { ContextProvider } from './ports/extensions';
import { UPDATE_PLAN_TOOL_ID } from './builtInToolIds';
import { PLAN_FIRST_NOTICE } from './steps/plan';

const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:read', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};

const provider = (id: string, text: string): ContextProvider => ({
  id,
  provide: () => text,
});

function longSession(count: number): ItemBody[] {
  const bodies: ItemBody[] = [user('first question')];
  for (let i = 1; i <= count; i++) {
    bodies.push(
      agentSays(`looking at ${i}`),
      call(`c${i}`, { step: i, toolId: 'catalog:read' }),
      result(`c${i}`, 'ok', { output: { text: `${i}`.repeat(800) } }),
    );
  }
  bodies.push(user('the new question'));
  return bodies;
}

describe('AdvanceRun: the record of each model input (D-34)', () => {
  it('gives one record per step, from which the log makes again what the model got', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [think('Look.'), callTool('m1', 'catalog:read')],
        [callTool('m2', 'catalog:read')],
        [say('Found it.')],
      ],
      extensions: { contextProviders: [provider('user', 'jane')] },
    });

    await t.execute();

    const records = t.modelInputs.records;
    expect(records.map(r => [r.sessionId, r.input.step])).toEqual([
      [sessionId, 1],
      [sessionId, 2],
      [sessionId, 3],
    ]);
    expect(records[0].input.provided).toContain('jane');
    expect(t.model.inputs).toHaveLength(3);
    const log = await t.read();
    records.forEach((record, i) => {
      expect(modelInputOfRecord(log, record.input)).toEqual(t.model.inputs[i]);
    });
  });

  it('makes again an input that starts with a summary and leaves out old steps', async () => {
    const t = await kit({
      tools: [readTool],
      budget: { tokenBudget: 700, keepRecentSteps: 2 },
      // Not offered, so that the budget is sized for the one tool.
      policy: { byTool: { [UPDATE_PLAN_TOOL_ID]: 'deny' } },
      log: longSession(8),
      script: [[say('The summary.')], [say('The answer.')]],
    });

    await t.execute();

    const steps = t.model.inputs.filter(
      input => input.system !== SUMMARY_PROMPT,
    );
    expect(steps).toHaveLength(1);
    const [record] = t.modelInputs.records;
    expect(record.input.layout.summarySeq).toBeDefined();
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(steps[0]);
  });

  it('makes again an input whose old outputs are shortened and old steps left out', async () => {
    const t = await kit({
      tools: [readTool],
      budget: { tokenBudget: 1, keepRecentSteps: 1 },
      log: longSession(4),
      script: [[say('The answer.')]],
    });

    await t.execute();

    const [record] = t.modelInputs.records;
    expect(record.input.layout.omitted.length).toBeGreaterThan(0);
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(
      t.model.inputs[t.model.inputs.length - 1],
    );
  });

  it('keeps the note of a run that plans first apart from the system prompt of the agent', async () => {
    const t = await kit({
      agent: { id: 'planner', systemPrompt: 'You plan.', planning: 'required' },
      script: [[say('done')]],
    });

    await t.execute();

    const [record] = t.modelInputs.records;
    expect(record.input.system).toContain('You plan.');
    expect(record.input.system).not.toContain(PLAN_FIRST_NOTICE);
    expect(record.input.instructions).toEqual([PLAN_FIRST_NOTICE]);
    expect(record.input.layout.staticInstructions).toBe(0);
    const sent = t.model.inputs[0];
    expect(sent.system).not.toContain(PLAN_FIRST_NOTICE);
    expect(sent.messages.at(-1)?.content).toContain(PLAN_FIRST_NOTICE);
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(sent);
  });

  it('keeps the streamed prefix stable when provider text changes between steps', async () => {
    const t = await kit({
      tools: [readTool],
      script: [[callTool('m1', 'catalog:read')], [say('Found it.')]],
      extensions: {
        contextProviders: [
          {
            id: 'entity',
            provide: ctx => `entity at step ${ctx.step}`,
          },
        ],
      },
    });

    await t.execute();

    const [first, second] = t.model.inputs;
    expect(second.system).toBe(first.system);
    expect(first.system).not.toContain('entity at step');
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(first.messages.at(-1)?.content).toContain('entity at step 1');
    expect(second.messages.at(-1)?.content).toContain('entity at step 2');
    expect(first.messages.at(-1)?.content).not.toBe(
      second.messages.at(-1)?.content,
    );
    // The tool loop keeps the earlier messages; only the trailing section moves.
    expect(second.messages.slice(0, -1).slice(0, 1)).toEqual([
      first.messages[0],
    ]);
    const log = await t.read();
    t.modelInputs.records.forEach((record, i) => {
      expect(modelInputOfRecord(log, record.input)).toEqual(t.model.inputs[i]);
    });
  });

  it('gives the record before the model is called', async () => {
    const calls: number[] = [];
    const t = await kit({
      tools: [readTool],
      script: [[callTool('m1', 'catalog:read')], [say('done')]],
      modelInputs: {
        record: async () => {
          calls.push(t.model.inputs.length);
        },
      },
    });

    await t.execute();

    expect(calls).toEqual([0, 1]);
  });

  it('throws what the record throws, and does not call the model', async () => {
    const t = await kit({
      script: [[say('never')]],
      modelInputs: {
        record: async (_sessionId, _input, fence) => {
          throw new LeaseLost(fence.runId);
        },
      },
    });

    await expect(t.execute()).rejects.toBeInstanceOf(LeaseLost);
    expect(t.model.inputs).toEqual([]);
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('records tools in the same sorted order sent to the model', async () => {
    const zetaTool: FakeTool = {
      descriptor: tool({ id: 'zeta:read', readOnly: true }),
      execute: () => ({ status: 'ok', output: {} }),
    };
    const alphaTool: FakeTool = {
      descriptor: tool({ id: 'alpha:read', readOnly: true }),
      execute: () => ({ status: 'ok', output: {} }),
    };
    const t = await kit({
      tools: [zetaTool, alphaTool],
      script: [[say('done')]],
    });

    await t.execute();

    const [record] = t.modelInputs.records;
    const sent = t.model.inputs[0];
    expect(sent.tools.map(item => item.id)).toEqual([
      'alpha:read',
      UPDATE_PLAN_TOOL_ID,
      'zeta:read',
    ]);
    expect(record.input.tools.map(item => item.id)).toEqual(
      sent.tools.map(item => item.id),
    );
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(sent);
  });

  it('records boundaryNonce so modelInputOfRecord reproduces exact page snapshot boundary tags', async () => {
    const t = await kit({
      log: [
        {
          kind: 'user_message',
          text: 'Check this page',
          page: {
            path: '/catalog/default/component/orders',
            snapshot: 'Orders UI',
          },
        },
      ],
      script: [[say('Looks healthy.')]],
    });

    const gen = t.loop.execute({
      ...t.request(),
      boundaryNonce: 'deadbeef0042',
    });
    for (let step = await gen.next(); !step.done; step = await gen.next()) {
      // drain
    }

    const [record] = t.modelInputs.records;
    const sent = t.model.inputs[0];
    expect(record.input.boundaryNonce).toBe('deadbeef0042');
    expect(sent.messages[0].content).toContain(
      '<current_page_snapshot nonce="deadbeef0042">',
    );
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(sent);
  });

  it('records prefixProvided so modelInputOfRecord reproduces the leading prefix context message', async () => {
    const t = await kit({
      log: [{ kind: 'user_message', text: 'Hello' }],
      script: [[say('Hi there.')]],
      extensions: {
        contextProviders: [
          {
            id: 'core-prefix',
            placement: 'prefix',
            provide: () => 'Core pinned fact',
          },
          {
            id: 'trailing-note',
            provide: () => 'Trailing dynamic fact',
          },
        ],
      },
    });

    await t.execute();

    const [record] = t.modelInputs.records;
    const sent = t.model.inputs[0];
    expect(record.input.prefixProvided).toContain('Core pinned fact');
    expect(record.input.provided).toContain('Trailing dynamic fact');
    expect(sent.messages[0].content).toContain('Core pinned fact');
    expect(modelInputOfRecord(await t.read(), record.input)).toEqual(sent);
  });
});
