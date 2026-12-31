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
import {
  agentSays,
  call,
  result,
  tool,
  user,
} from '../domain/__testUtils__/items';
import { callTool, say, usedTokens } from '../testing';
import type { FakeTool } from '../testing';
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

describe('AdvanceRun: the tokens of the run', () => {
  it('adds the tokens of every model call to the usage it stores', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [callTool('m1', 'catalog:read'), usedTokens(120, 30)],
        [say('done'), usedTokens(200, 8)],
      ],
    });

    await t.execute();

    expect(t.lastUsage()).toMatchObject({
      stepsUsed: 2,
      toolCallsUsed: 1,
      inputTokens: 320,
      outputTokens: 38,
      lastInputTokens: 200,
    });
  });

  it('counts the last usage a call reports once', async () => {
    const t = await kit({
      script: [[usedTokens(1, 1), say('a'), usedTokens(5, 6)]],
    });

    await t.execute();

    expect(t.lastUsage()).toMatchObject({
      inputTokens: 5,
      outputTokens: 6,
      lastInputTokens: 5,
    });
  });

  it('stores no tokens when the model reports none', async () => {
    const t = await kit({ script: [[say('a')], [say('b')]] });

    await t.execute();

    expect(t.lastUsage()).not.toHaveProperty('inputTokens');
    expect(t.lastUsage()).not.toHaveProperty('outputTokens');
    expect(t.lastUsage()).not.toHaveProperty('lastInputTokens');
    expect(t.lastUsage()).not.toHaveProperty('cachedInputTokens');
    expect(t.lastUsage()).not.toHaveProperty('cacheWriteTokens');
  });

  it('adds the cache tokens of the calls that report them', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [
          callTool('m1', 'catalog:read'),
          {
            type: 'usage',
            inputTokens: 120,
            outputTokens: 30,
            cachedInputTokens: 0,
          },
        ],
        [
          say('done'),
          {
            type: 'usage',
            inputTokens: 200,
            outputTokens: 8,
            cachedInputTokens: 150,
            cacheWriteTokens: 40,
          },
        ],
      ],
    });

    await t.execute();

    expect(t.lastUsage()).toMatchObject({
      inputTokens: 320,
      cachedInputTokens: 150,
      cacheWriteTokens: 40,
    });
  });

  it('adds nothing for a call without usage, and keeps what other calls reported', async () => {
    const t = await kit({
      tools: [readTool],
      script: [
        [callTool('m1', 'catalog:read'), usedTokens(10, 2)],
        [say('done')],
      ],
    });

    await t.execute();

    expect(t.lastUsage()).toMatchObject({
      inputTokens: 10,
      outputTokens: 2,
      lastInputTokens: 10,
    });
  });

  it('goes on from the tokens the run had when it is carried on', async () => {
    const t = await kit({ script: [[say('again'), usedTokens(7, 3)]] });

    await t.execute({
      stepsUsed: 1,
      toolCallsUsed: 0,
      elapsedSeconds: 2,
      inputTokens: 100,
      outputTokens: 20,
      lastInputTokens: 100,
    });

    expect(t.lastUsage()).toMatchObject({
      inputTokens: 107,
      outputTokens: 23,
      lastInputTokens: 7,
    });
  });

  // The script cannot report usage and then fail, so these calls replace the
  // stream of the scripted model.
  it('counts the tokens of a call that reported them and then failed', async () => {
    const t = await kit({ script: [[say('unused')]] });
    t.model.stream = async function* failing() {
      yield usedTokens(9, 1);
      throw new Error('server error');
    };

    const { outcome } = await t.execute();

    expect(outcome).toMatchObject({ status: 'failed' });
    expect(t.lastUsage()).toMatchObject({
      inputTokens: 9,
      outputTokens: 1,
      lastInputTokens: 9,
    });
  });

  it('counts the tokens of a call that reported them and then was stopped', async () => {
    const t = await kit({ script: [[say('unused')]] });
    t.model.stream = async function* stopped(_input, opts) {
      yield usedTokens(9, 1);
      t.controller.abort();
      if (!opts.signal.aborted) throw new Error('the signal did not abort');
      throw new Error('aborted');
    };

    const { outcome } = await t.execute();

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(t.lastUsage()).toMatchObject({
      inputTokens: 9,
      outputTokens: 1,
      lastInputTokens: 9,
    });
  });

  it('counts the tokens of the summary with the tokens of the step, keeping lastInputTokens for the step only', async () => {
    const bodies: ItemBody[] = [user('first question')];
    for (let i = 1; i <= 8; i++) {
      bodies.push(
        agentSays(`looking at ${i}`),
        call(`c${i}`, { step: i }),
        result(`c${i}`, 'ok', { output: { text: `${i}`.repeat(800) } }),
      );
    }
    bodies.push(user('question after step 8'));
    const t = await kit({
      tools: [readTool],
      budget: { tokenBudget: 700, keepRecentSteps: 2 },
      log: bodies,
      script: [
        [say('The summary.'), usedTokens(500, 40)],
        [say('The answer.'), usedTokens(300, 10)],
      ],
    });

    await t.execute();

    expect((await t.kinds()).slice(-2)).toEqual(['summary', 'agent_message']);
    expect(t.lastUsage()).toMatchObject({
      inputTokens: 800,
      outputTokens: 50,
      lastInputTokens: 300,
    });
  });

  it('does not record summary call tokens as lastInputTokens when the step reports no usage', async () => {
    const bodies: ItemBody[] = [user('first question')];
    for (let i = 1; i <= 8; i++) {
      bodies.push(
        agentSays(`looking at ${i}`),
        call(`c${i}`, { step: i }),
        result(`c${i}`, 'ok', { output: { text: `${i}`.repeat(800) } }),
      );
    }
    bodies.push(user('question after step 8'));
    const t = await kit({
      tools: [readTool],
      budget: { tokenBudget: 700, keepRecentSteps: 2 },
      log: bodies,
      script: [
        [say('The summary.'), usedTokens(500, 40)],
        [say('The answer.')],
      ],
    });

    await t.execute();

    expect(t.lastUsage()).toMatchObject({
      inputTokens: 500,
      outputTokens: 40,
    });
    expect(t.lastUsage()).not.toHaveProperty('lastInputTokens');
  });
});
