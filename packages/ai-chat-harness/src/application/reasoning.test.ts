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

import { tool } from '../domain/fixtures';
import { callTool, say, think } from '../testing';
import type { FakeTool, ScriptedStep } from '../testing';
import { kit as baseKit } from '../testing/fixture';
import { UPDATE_PLAN_TOOL_ID } from './steps/plan';

const kit = (options: Parameters<typeof baseKit>[0]) =>
  baseKit({
    policy: { byTool: { [UPDATE_PLAN_TOOL_ID]: 'deny' } },
    ...options,
  });

const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:read', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};

/** The script without its reasoning chunks. */
const withoutReasoning = (script: ScriptedStep[]): ScriptedStep[] =>
  script.map(step =>
    Array.isArray(step)
      ? step.filter(chunk => chunk.type !== 'reasoning')
      : step,
  );

/**
 * The inputs with each call id replaced by the order it first appears in: a
 * reasoning item takes an id of the generator for its draft, so the ids of
 * the calls after it differ.
 */
function callIdsByOrder(inputs: unknown): unknown {
  const seen = new Map<string, string>();
  return JSON.parse(
    JSON.stringify(inputs).replace(/call-\d+/g, id => {
      if (!seen.has(id)) seen.set(id, `id-${seen.size + 1}`);
      return seen.get(id)!;
    }),
  );
}

describe('AdvanceRun: the reasoning of the model (D-33)', () => {
  it('writes the reasoning before the text, in the same append', async () => {
    const t = await kit({
      script: [[think('The user '), think('asks.'), say('Hello.')]],
    });
    const appends: string[][] = [];
    const append = t.items.append.bind(t.items);
    t.items.append = async (id, drafts, fence) => {
      appends.push(drafts.map(draft => draft.kind));
      return append(id, drafts, fence);
    };

    const { events, outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    expect(appends).toEqual([['reasoning', 'agent_message']]);
    const log = await t.read();
    expect(log.slice(1)).toMatchObject([
      { kind: 'reasoning', text: 'The user asks.', readUpToSeq: 1 },
      { kind: 'agent_message', text: 'Hello.', readUpToSeq: 1 },
    ]);
    const reasoningDraft = events.find(
      event => event.type === 'item.started' && event.kind === 'reasoning',
    );
    expect(reasoningDraft).toBeDefined();
    const draftId =
      reasoningDraft?.type === 'item.started'
        ? reasoningDraft.draftId
        : undefined;
    expect(
      events.flatMap(event =>
        event.type === 'item.delta' && event.draftId === draftId
          ? [event.text]
          : [],
      ),
    ).toEqual(['The user ', 'asks.']);
    const completed = events.flatMap(event =>
      event.type === 'item.completed' ? [event] : [],
    );
    expect(completed.map(event => event.item.kind)).toEqual([
      'reasoning',
      'agent_message',
    ]);
    expect(completed[0].draftId).toBe(draftId);
  });

  it('writes the reasoning before the calls of a step without text', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [think('Look it up.'), callTool('m1', 'catalog:read')],
        [say('Found it.')],
      ],
    });

    await t.execute();

    expect(await t.kinds()).toEqual([
      'user_message',
      'reasoning',
      'tool_call',
      'tool_result',
      'agent_message',
    ]);
  });

  it('keeps reasoning that comes after the text in the one item before it', async () => {
    const t = await kit({
      script: [[think('first '), say('Hello.'), think('second')]],
    });

    await t.execute();

    const log = await t.read();
    expect(log.slice(1)).toMatchObject([
      { kind: 'reasoning', text: 'first second' },
      { kind: 'agent_message', text: 'Hello.' },
    ]);
  });

  it('writes no item for blank reasoning', async () => {
    const t = await kit({ script: [[think('  '), think('\n'), say('Hi.')]] });

    const { events } = await t.execute();

    expect(await t.kinds()).toEqual(['user_message', 'agent_message']);
    expect(
      events.some(
        event => event.type === 'item.started' && event.kind === 'reasoning',
      ),
    ).toBe(false);
  });

  it('writes nothing and fails when the model gave only reasoning', async () => {
    const t = await kit({ script: [[think('Hmm.')]] });

    const { outcome } = await t.execute();

    expect(outcome).toEqual({
      status: 'failed',
      message: 'The model gave no answer.',
    });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('sends the same model input with and without reasoning in the log', async () => {
    const script: ScriptedStep[] = [
      [think('Step one.'), say('Checking.'), callTool('m1', 'catalog:read')],
      [think('Step two.'), callTool('m2', 'catalog:read')],
      [think('Done now.'), say('It is service-a.')],
    ];
    const reasoned = await kit({ tools: [readTool], script });
    const plain = await kit({
      tools: [readTool],
      script: withoutReasoning(script),
    });

    await reasoned.execute();
    await plain.execute();

    expect(reasoned.model.inputs).toHaveLength(3);
    expect(callIdsByOrder(reasoned.model.inputs)).toEqual(
      callIdsByOrder(plain.model.inputs),
    );
    for (const text of ['Step one.', 'Step two.', 'Done now.']) {
      expect(JSON.stringify(reasoned.model.inputs)).not.toContain(text);
    }
    const kinds = (await reasoned.read()).map(item => item.kind);
    expect(kinds.filter(kind => kind === 'reasoning')).toHaveLength(3);
  });
});
