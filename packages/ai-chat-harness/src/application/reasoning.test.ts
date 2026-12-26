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

import { agentSays, reasons, tool, user } from '../domain/__testUtils__/items';
import { callTool, say, think } from '../testing';
import type { FakeTool } from '../testing';
import type { ModelInput } from '../domain';
import { kit as baseKit } from './__testUtils__/kit';
import { UPDATE_PLAN_TOOL_ID } from './builtInToolIds';

const kit = (options: Parameters<typeof baseKit>[0]) =>
  baseKit({
    policy: { byTool: { [UPDATE_PLAN_TOOL_ID]: 'deny' } },
    ...options,
  });

const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:read', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};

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
      reason: 'empty',
    });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('sends the same-turn reasoning and opaque providerMetadata back on the next model call', async () => {
    const meta = { anthropic: { signature: 'sig-1' } };
    const t = await kit({
      tools: [readTool],
      script: [
        [think('Look it up.', meta), callTool('m1', 'catalog:read')],
        [say('Found it.')],
      ],
    });

    await t.execute();

    expect(t.model.inputs).toHaveLength(2);
    const second = t.model.inputs[1];
    const assistant = second.messages.find(m => m.role === 'assistant');
    expect(assistant).toMatchObject({
      role: 'assistant',
      reasoning: { text: 'Look it up.', providerMetadata: meta },
    });
  });

  it('merges the metadata of reasoning chunks per provider, keeping earlier fields', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [
          think('Look ', { anthropic: { redactedData: 'r-1' } }),
          think('it up.', { anthropic: { signature: 'sig-1' } }),
          callTool('m1', 'catalog:read'),
        ],
        [say('Found it.')],
      ],
    });

    await t.execute();

    const assistant = t.model.inputs[1].messages.find(
      m => m.role === 'assistant',
    );
    expect(assistant).toMatchObject({
      reasoning: {
        text: 'Look it up.',
        providerMetadata: {
          anthropic: { redactedData: 'r-1', signature: 'sig-1' },
        },
      },
    });
  });

  it('sends the providerMetadata of the calls of the turn back, also of a refused call, and not in the next turn', async () => {
    const signed = (id: string, toolId: string) => ({
      ...callTool(id, toolId),
      providerMetadata: { google: { thoughtSignature: `sig-${id}` } },
    });
    const t = await kit({
      tools: [readTool],
      script: [
        [signed('m1', 'catalog:read'), signed('m2', 'no:such-tool')],
        [say('Found it.')],
      ],
    });

    await t.execute();

    const metadataOf = (input: ModelInput) =>
      input.messages.flatMap(message =>
        message.role === 'assistant'
          ? message.toolCalls.map(call => call.providerMetadata)
          : [],
      );
    expect(metadataOf(t.model.inputs[1])).toEqual([
      { google: { thoughtSignature: 'sig-m1' } },
      { google: { thoughtSignature: 'sig-m2' } },
    ]);

    const next = await kit({
      tools: [readTool],
      log: [...(await t.read()), user('second')],
      script: [[say('Second answer.')]],
    });
    await next.execute();
    expect(metadataOf(next.model.inputs[0])).toEqual([undefined, undefined]);
  });

  it('does not send the previous turn reasoning after a new user message', async () => {
    const t = await kit({
      log: [
        user('first'),
        reasons('Old thought.', 1),
        agentSays('First answer.', 1),
        user('second'),
      ],
      script: [[say('Second answer.')]],
    });

    await t.execute();

    expect(t.model.inputs).toHaveLength(1);
    expect(JSON.stringify(t.model.inputs[0])).not.toContain('Old thought.');
    expect(
      t.model.inputs[0].messages
        .filter(message => message.role === 'assistant')
        .map(message => message.reasoning),
    ).toEqual([undefined]);
  });
});
