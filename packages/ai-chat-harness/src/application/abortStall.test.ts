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

import type { ModelChunk } from './ports/ModelClient';
import {
  agentSays,
  call,
  result,
  tool,
  user,
} from '../domain/__testUtils__/items';
import { callTool, say, think } from '../testing';
import type { FakeTool } from '../testing';
import { kit as baseKit } from './__testUtils__/kit';
import { untilAborted } from './steps/abortable';
import { UPDATE_PLAN_TOOL_ID } from './builtInToolIds';

const kit = (options: Parameters<typeof baseKit>[0]) =>
  baseKit({
    policy: { byTool: { [UPDATE_PLAN_TOOL_ID]: 'deny' } },
    ...options,
  });

const readTool: FakeTool = {
  descriptor: tool({ id: 'catalog:get-entity', readOnly: true }),
  execute: () => ({ status: 'ok', output: { name: 'service-a' } }),
};

/** A promise that never settles: a call that does not look at its signal. */
const forever = () => new Promise<never>(() => {});

/** A model call that gives one chunk and then hangs, whatever the signal says. */
async function* hangsAfterText(): AsyncGenerator<ModelChunk> {
  yield say('partial');
  await forever();
}

describe('untilAborted', () => {
  it('passes the chunks on and ends with the source', async () => {
    const chunks: string[] = [];
    async function* source() {
      yield 'a';
      yield 'b';
    }
    for await (const chunk of untilAborted(
      source(),
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual(['a', 'b']);
  });

  it('throws on an abort while the source waits, and closes it in the background', async () => {
    const controller = new AbortController();
    const returned = jest.fn().mockResolvedValue({ done: true });
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: forever,
        return: returned,
      }),
    };
    const reading = (async () => {
      for await (const _chunk of untilAborted(source, controller.signal)) {
        // never
      }
    })();
    controller.abort();
    await expect(reading).rejects.toBeDefined();
    expect(returned).toHaveBeenCalledTimes(1);
  });

  it('passes on nothing that comes after the abort, and ignores a late failure', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail: (error: Error) => void = () => {};
      const source: AsyncIterable<string> = {
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise((_resolve, reject) => {
              fail = reject;
            }),
          return: () => Promise.reject(new Error('close failed')),
        }),
      };
      const reading = (async () => {
        for await (const chunk of untilAborted(source, controller.signal)) {
          seen.push(chunk);
        }
      })();
      controller.abort();
      await expect(reading).rejects.toBeDefined();
      fail(new Error('late'));
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(seen).toEqual([]);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('closes the source when the reader stops early', async () => {
    const returned = jest.fn().mockResolvedValue({ done: true });
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: 'a' }),
        return: returned,
      }),
    };
    for await (const _chunk of untilAborted(
      source,
      new AbortController().signal,
    )) {
      break;
    }
    expect(returned).toHaveBeenCalledTimes(1);
  });
});

describe('AdvanceRun: a step that does not look at the signal', () => {
  it('ends a cancelled run although the model call never ends, and writes nothing of it', async () => {
    const t = await kit({ script: [[]] });
    t.model.stream = hangsAfterText;
    setTimeout(() => t.controller.abort(), 20);

    const { outcome, events } = await t.execute();

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(events.at(-1)).toEqual({ type: 'run.ended', outcome });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('sends no item event once the signal has aborted', async () => {
    const t = await kit({ script: [[]] });
    const gate = new AbortController();
    t.model.stream = async function* () {
      yield say('before');
      gate.abort();
      t.controller.abort();
      // The model went on without noticing the abort.
      yield say(' after');
      yield say(' more');
    };

    const { events } = await t.execute();

    const deltas = events.flatMap(event =>
      event.type === 'item.delta' ? [event.text] : [],
    );
    expect(deltas).toEqual(['before']);
  });

  it('ends a run at the deadline although the model call never ends', async () => {
    const t = await kit({
      script: [[]],
      limits: { runTimeoutSeconds: 0.05 },
    });
    t.model.stream = hangsAfterText;

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('ends a cancelled run although tools.list never answers', async () => {
    const t = await kit({ script: [[say('never')]], tools: [readTool] });
    let signalSeen: AbortSignal | undefined;
    t.tools.list = async (_ctx, opts) => {
      signalSeen = opts?.signal;
      return forever();
    };
    setTimeout(() => t.controller.abort(), 20);

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'cancelled' });
    // The gateway is given the signal, so it can stop its own work.
    expect(signalSeen).toBeDefined();
    expect(signalSeen?.aborted).toBe(true);
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('ends a run at the deadline although tools.list never answers', async () => {
    const t = await kit({
      script: [[say('never')]],
      limits: { runTimeoutSeconds: 0.05 },
    });
    t.tools.list = forever;

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
  });

  it('ends a cancelled run although tools.validate never answers', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [readTool],
    });
    let signalSeen: AbortSignal | undefined;
    t.tools.validate = async (_id, _input, _ctx, opts) => {
      signalSeen = opts?.signal;
      return forever();
    };
    setTimeout(() => t.controller.abort(), 20);

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(signalSeen?.aborted).toBe(true);
    expect(await t.kinds()).toEqual(['user_message']);
  });

  it('ends a run at the deadline although tools.validate never answers', async () => {
    const t = await kit({
      script: [[callTool('m1', 'catalog:get-entity')], [say('never')]],
      tools: [readTool],
      limits: { runTimeoutSeconds: 0.05 },
    });
    t.tools.validate = forever;

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed', endReason: 'timeout' });
  });

  it('still fails the run when tools.list throws', async () => {
    const t = await kit({ script: [[say('never')]] });
    t.tools.list = async () => {
      throw new Error('registry down');
    };

    await expect(t.execute()).rejects.toThrow('registry down');
  });

  it('ends a cancelled run although the model call of the summary never ends', async () => {
    const t = await kit({
      script: [[]],
      budget: { tokenBudget: 700, keepRecentSteps: 2 },
      log: [
        user('first question'),
        ...Array.from({ length: 8 }, (_v, i) => [
          agentSays(`looking at ${i}`),
          call(`c${i}`, { step: i + 1 }),
          result(`c${i}`, 'ok', { output: { text: `${i}`.repeat(800) } }),
        ]).flat(),
        user('question'),
      ],
      tools: [readTool],
    });
    t.model.stream = async function* (input) {
      if (input.tools.length === 0) await forever();
      yield say('answer');
    };
    setTimeout(() => t.controller.abort(), 30);

    const { outcome, events } = await t.execute();

    expect(events.some(event => event.type === 'summary.started')).toBe(true);
    expect(outcome).toEqual({ status: 'cancelled' });
    expect((await t.kinds()).includes('summary')).toBe(false);
  });
});

describe('AdvanceRun: reasoning without text (D-33)', () => {
  it('keeps a sealed reasoning block that has only provider metadata', async () => {
    const t = await kit({
      script: [[think('', { anthropic: { signature: 'sealed' } }), say('Hi.')]],
    });

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'completed' });
    const log = await t.read();
    expect(log.slice(1)).toMatchObject([
      {
        kind: 'reasoning',
        text: '',
        providerMetadata: { anthropic: { signature: 'sealed' } },
      },
      { kind: 'agent_message', text: 'Hi.' },
    ]);
  });

  it('still writes nothing for blank reasoning without metadata', async () => {
    const t = await kit({ script: [[think('  '), say('Hi.')]] });

    await t.execute();

    expect(await t.kinds()).toEqual(['user_message', 'agent_message']);
  });
});

describe('AdvanceRun: update_plan when afterToolCall fails (4-02)', () => {
  const plan = {
    items: [
      { text: 'Look', status: 'in_progress' },
      { text: 'Answer', status: 'pending' },
    ],
  };

  it('writes no plan_update when an afterToolCall hook throws', async () => {
    const t = await baseKit({
      script: [[callTool('m1', UPDATE_PLAN_TOOL_ID, plan)], [say('ok')]],
      extensions: {
        hooks: {
          afterToolCall: [
            () => {
              throw new Error('hook failed');
            },
          ],
        },
      },
    });

    await t.execute();

    const log = await t.read();
    expect(log.some(item => item.kind === 'plan_update')).toBe(false);
    expect(log.find(item => item.kind === 'tool_result')).toMatchObject({
      status: 'error',
    });
  });

  it('writes the plan_update when the hooks let the result through', async () => {
    const t = await baseKit({
      script: [[callTool('m1', UPDATE_PLAN_TOOL_ID, plan)], [say('ok')]],
      extensions: { hooks: { afterToolCall: [(_call, output) => output] } },
    });

    await t.execute();

    expect((await t.read()).some(item => item.kind === 'plan_update')).toBe(
      true,
    );
  });
});
