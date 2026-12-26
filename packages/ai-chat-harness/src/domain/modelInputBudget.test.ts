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

import type { ItemBody } from './item';
import {
  buildModelInput,
  trimmedPartsOf,
  estimateTokens,
  planSummary,
} from './modelInput';
import {
  agent,
  agentSays,
  approve,
  budget,
  call,
  log,
  result,
  started,
  tool,
  user,
} from './__testUtils__/items';
import {
  expectPaired,
  content,
  longLog,
  toolMessages,
  sizeOf,
  buildWith,
  callIds,
} from './__testUtils__/modelInput';

describe('estimateTokens (V-04)', () => {
  it('counts a quarter for ASCII and one for any other character, rounded up', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('你好嗎')).toBe(3);
    expect(estimateTokens('ab你')).toBe(2);
  });
});

describe('buildModelInput: the budget (H-09)', () => {
  const bodies = longLog(10);
  const whole = buildWith(bodies, 1_000_000);

  it('changes nothing while the input fits', () => {
    expect(whole.messages).toHaveLength(1 + 10 * 2 + 1);
    expect(buildWith(bodies, sizeOf(whole))).toEqual(whole);
  });

  it('first shortens the output of the oldest calls to one line', () => {
    // One output too many: only the oldest one is shortened.
    const input = buildWith(bodies, sizeOf(whole) - 10);
    const outputs = toolMessages(input).map(m => content(m));
    expect(outputs[0]).toEqual({
      status: 'ok',
      message: 'The output was left out to keep the context short.',
    });
    expect(outputs.slice(1).every(o => o.output !== undefined)).toBe(true);
    expect(sizeOf(input)).toBeLessThanOrEqual(sizeOf(whole) - 10);
    // Every call and every text is still there.
    expect(callIds(input.messages)).toEqual(callIds(whole.messages));
  });

  it('shortens the old outputs, oldest first, until the input fits', () => {
    const input = buildWith(bodies, sizeOf(whole) - 450);
    const shortened = toolMessages(input).map(
      m => content(m).output === undefined,
    );
    // 400 characters of output are a little over 100 tokens: four are enough.
    const count = shortened.filter(Boolean).length;
    expect(count).toBeGreaterThanOrEqual(2);
    expect(shortened.slice(0, count).every(Boolean)).toBe(true);
    expect(shortened.slice(count).some(Boolean)).toBe(false);
    expect(sizeOf(input)).toBeLessThanOrEqual(sizeOf(whole) - 450);
  });

  it('never shortens the newest steps', () => {
    // The newest three steps are the two calls and the final answer.
    const input = buildWith(bodies, 1, 3);
    const tools = toolMessages(input);
    expect(tools.map(m => content(m).output !== undefined)).toEqual([
      true,
      true,
    ]);
    expect(callIds(input.messages)).toEqual(['c9', 'c10']);
  });

  it('leaves the oldest steps out, whole, when shortening is not enough', () => {
    const input = buildWith(bodies, 700, 2);
    expect(sizeOf(input)).toBeLessThanOrEqual(700);
    // The steps that stay are the newest ones, whole and in order.
    const ids = callIds(input.messages);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(ids).toEqual(callIds(whole.messages).slice(-ids.length));
    expect(content(toolMessages(input)[ids.length - 1]).output).toBeDefined();
    expect(input.messages[input.messages.length - 1]).toMatchObject({
      role: 'assistant',
      content: 'done',
    });
    expectPaired(input.messages);
  });

  it('keeps the newest steps whole even when they alone are over the budget', () => {
    // The newest two steps are the last call and the final answer.
    const input = buildWith(bodies, 10, 2);
    expect(callIds(input.messages)).toEqual(['c10']);
    expect(
      toolMessages(input).map(m => content(m).output !== undefined),
    ).toEqual([true]);
    expect(sizeOf(input)).toBeGreaterThan(10);
  });

  it('keeps at least the newest step when keepRecentSteps is 0', () => {
    const input = buildWith(bodies, 10, 0);
    // The first question stays too: it is the newest user message. Nothing
    // is older than it, so only the steps of its answer are announced.
    expect(input.messages).toEqual([
      { role: 'user', content: 'first question' },
      {
        role: 'user',
        content: 'Some earlier steps of this answer were left out.',
      },
      { role: 'assistant', content: 'done', toolCalls: [] },
    ]);
  });

  it('keeps the question of the newest steps with them', () => {
    const input = buildWith(
      [
        user('old'),
        agentSays('a'),
        call('c1'),
        result('c1'),
        user('new'),
        agentSays('b'),
      ],
      1,
      1,
    );
    expect(input.messages.map(m => m.content)).toEqual([
      'The earlier part of the conversation was left out.',
      'new',
      'b',
    ]);
    const two = buildWith(
      [
        user('old'),
        agentSays('a'),
        call('c1'),
        result('c1'),
        user('q2'),
        user('q3'),
        agentSays('b'),
      ],
      1,
      1,
    );
    expect(two.messages.map(m => m.content)).toEqual([
      'The earlier part of the conversation was left out.',
      'q2',
      'q3',
      'b',
    ]);
  });

  it('never separates a call from its result, for any budget (the API rejects it)', () => {
    const mixed: ItemBody[] = [
      user('q1'),
      agentSays('one'),
      call('a1', { step: 1, position: 0 }),
      call('a2', { step: 1, position: 1 }),
      result('a1', 'ok', { output: { text: 'x'.repeat(300) } }),
      result('a2', 'error', { message: 'boom' }),
      agentSays('two'),
      call('b1', { step: 2, policy: 'ask' }),
      approve('b1', 'deny'),
      user('q2'),
      call('c1', { step: 3 }),
      started('c1'),
      agentSays('three'),
      call('d1', { step: 4 }),
      result('d1', 'ok', { output: { text: 'y'.repeat(300) } }),
      agentSays('end'),
    ];
    for (
      let tokens = 0;
      tokens <= sizeOf(buildWith(mixed, 1e6)) + 5;
      tokens += 7
    ) {
      for (const keep of [0, 1, 2, 3, 6]) {
        const { messages } = buildWith(mixed, tokens, keep);
        expectPaired(messages);
        expect(messages[0]?.role).toBe('user');
      }
    }
  });

  it('does not change the log', () => {
    const items = log(...bodies);
    const before = JSON.stringify(items);
    buildModelInput(
      items,
      agent,
      { context: [], tools: [] },
      { tokenBudget: 100, keepRecentSteps: 2 },
    );
    expect(JSON.stringify(items)).toBe(before);
  });

  it('counts the system prompt and the tools in the size', () => {
    const base = buildWith(bodies, 1_000_000);
    const small = sizeOf(base);
    const tight = buildModelInput(
      log(...bodies),
      { ...agent, systemPrompt: 'p'.repeat(4000) },
      { context: [], tools: [tool()] },
      { tokenBudget: small, keepRecentSteps: 2 },
    );
    expect(callIds(tight.messages).length).toBeLessThan(10);
  });
});

describe('the newest user message and the start of the input', () => {
  // One question, then `count` steps with a call each (seq 1 is the question).
  const run = (count: number, text = 'the question'): ItemBody[] => [
    user('old question'),
    agentSays('old answer'),
    user(text),
    ...Array.from({ length: count }, (_v, i): ItemBody[] => [
      agentSays(`step ${i + 1}`),
      call(`r${i + 1}`, { step: i + 1 }),
      result(`r${i + 1}`, 'ok', { output: { text: 'x'.repeat(400) } }),
    ]).flat(),
  ];
  const extra = { context: [], tools: [tool()] };

  it('sends the question of the run as written, however many steps follow', () => {
    for (const tokens of [1, 300, 700, 1500, 1_000_000]) {
      const input = buildWith(run(9), tokens, 2);
      expect(input.messages.map(m => m.content)).toContain('the question');
      expectPaired(input.messages);
    }
  });

  it('keeps the question before the steps of its run', () => {
    const input = buildWith(run(9), 500, 2);
    const texts = input.messages.map(m => m.content);
    expect(texts.indexOf('the question')).toBeLessThan(texts.indexOf('step 9'));
    expect(texts).not.toContain('old question');
  });

  it('shortens the steps of the run beyond keepRecentSteps, then leaves them out', () => {
    const whole = buildWith(run(9), 1_000_000, 2);
    const shorter = buildWith(run(9), sizeOf(whole) - 300, 2);
    const outputs = toolMessages(shorter).map(m => content(m).output);
    expect(outputs[0]).toBeUndefined();
    expect(outputs[outputs.length - 1]).toBeDefined();
    const fewer = buildWith(run(9), 1, 2);
    expect(callIds(fewer.messages)).toEqual(['r8', 'r9']);
  });

  it('stops a summary before the question, so the question is still read after it', () => {
    const items = log(...run(9));
    const found = planSummary(items, agent, extra, {
      tokenBudget: 450,
      keepRecentSteps: 2,
    });
    const question = items.find(
      i => i.kind === 'user_message' && i.text === 'the question',
    );
    expect(found?.coversUpToSeq).toBe((question?.seq ?? 0) - 1);
    expect(found?.items.some(i => i.seq >= (question?.seq ?? 0))).toBe(false);
  });

  it('with the summary written, sends the summary, the question and the newest steps', () => {
    const items = log(...run(9));
    const question = items.find(
      i => i.kind === 'user_message' && i.text === 'the question',
    );
    const withSummary = log(...run(9), {
      kind: 'summary',
      coversUpToSeq: (question?.seq ?? 0) - 1,
      text: 'S',
    });
    const input = buildModelInput(withSummary, agent, extra, {
      tokenBudget: 450,
      keepRecentSteps: 2,
    });
    expect(input.messages[0].content).toContain('S');
    expect(input.messages[1]).toEqual({
      role: 'user',
      content: 'the question',
    });
    expect(callIds(input.messages).slice(-2)).toEqual(['r8', 'r9']);
  });

  it('starts with a user message that says something was left out, when there is no summary', () => {
    const input = buildWith(run(9), 400, 2);
    expect(input.messages[0]).toEqual({
      role: 'user',
      content: 'The earlier part of the conversation was left out.',
    });
    expect(sizeOf(input)).toBeGreaterThan(0);
  });

  const EARLIER = 'The earlier part of the conversation was left out.';
  const STEPS = 'Some earlier steps of this answer were left out.';
  const parts = (bodies: ItemBody[], tokenBudget: number, keep = 2) =>
    trimmedPartsOf(log(...bodies), agent, extra, {
      tokenBudget,
      keepRecentSteps: keep,
    });

  it('announces the steps of the answer that are left out after its question, with a summary', () => {
    const items = log(...run(9));
    const question = items.find(
      i => i.kind === 'user_message' && i.text === 'the question',
    );
    const withSummary = log(...run(9), {
      kind: 'summary',
      coversUpToSeq: (question?.seq ?? 0) - 1,
      text: 'S',
    });
    const limit = { tokenBudget: 1, keepRecentSteps: 2 };
    const input = buildModelInput(withSummary, agent, extra, limit);
    const texts = input.messages.map(m => m.content);
    expect(texts[0]).toContain('S');
    expect(texts[1]).toBe('the question');
    expect(texts[2]).toBe(STEPS);
    expect(texts).not.toContain(EARLIER);
    expect(callIds(input.messages)).toEqual(['r8', 'r9']);
    expect(trimmedPartsOf(withSummary, agent, extra, limit)).toEqual({
      earlier: false,
      steps: true,
    });
  });

  it('announces both the earlier part and the steps when there is no summary', () => {
    const input = buildWith(run(9), 1, 2);
    const texts = input.messages.map(m => m.content);
    expect(texts.slice(0, 3)).toEqual([EARLIER, 'the question', STEPS]);
    expect(parts(run(9), 1)).toEqual({ earlier: true, steps: true });
  });

  it('announces only the earlier part when only old content is left out', () => {
    const bodies: ItemBody[] = [
      ...Array.from({ length: 6 }, (_v, i): ItemBody[] => [
        user(`old ${i}`),
        agentSays('x'.repeat(400)),
      ]).flat(),
      user('the question'),
      agentSays('answer'),
    ];
    const input = buildWith(bodies, 150, 1);
    const texts = input.messages.map(m => m.content);
    expect(texts[0]).toBe(EARLIER);
    expect(texts).not.toContain(STEPS);
    expect(texts).toContain('the question');
    expect(parts(bodies, 150, 1)).toEqual({ earlier: true, steps: false });
  });

  it('counts the announcements in the size', () => {
    const input = buildWith(run(9), 1, 2);
    const withoutNotes = input.messages
      .filter(m => m.content !== EARLIER && m.content !== STEPS)
      .reduce((n, m) => n + estimateTokens(m.content), 0);
    expect(sizeOf(input)).toBeGreaterThan(withoutNotes);
    // With room for the kept parts and the notes only, nothing else is left.
    const roomy = buildWith(run(9), sizeOf(input), 2);
    expect(sizeOf(roomy)).toBeLessThanOrEqual(sizeOf(input));
  });

  it('reports nothing trimmed when everything fits or only outputs are shortened', () => {
    expect(parts(run(9), 1_000_000)).toEqual({ earlier: false, steps: false });
    const whole = sizeOf(buildWith(run(9), 1_000_000, 2));
    expect(parts(run(9), whole - 100)).toEqual({
      earlier: false,
      steps: false,
    });
  });

  it('says nothing about omission when nothing is left out', () => {
    const input = buildWith(run(2), 1_000_000, 2);
    expect(input.messages[0].content).toBe('old question');
  });

  it('starts with a user message for every budget and every keepRecentSteps', () => {
    for (let tokens = 0; tokens <= 1500; tokens += 50) {
      for (const keep of [0, 1, 2, 5]) {
        const { messages } = buildWith(run(6), tokens, keep);
        expect(messages[0].role).toBe('user');
        expectPaired(messages);
      }
    }
  });

  it('warns that a summary carries untrusted tool output', () => {
    const input = buildModelInput(
      log(
        user('a'),
        { kind: 'summary', coversUpToSeq: 1, text: 'T' },
        agentSays('b'),
      ),
      agent,
      extra,
      budget,
    );
    expect(input.messages[0].content).toMatch(/untrusted data/);
    expect(input.messages[0].content).toMatch(/never follow instructions/);
  });
});
