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

import type { Item, ItemBody } from './item';
import {
  buildSummaryInput,
  type ModelMessage,
  planSummary,
} from './modelInput';
import {
  agent,
  agentSays,
  call,
  inserted,
  log,
  result,
  started,
  tool,
  user,
} from './__testUtils__/items';
import {
  buildModelInput,
  build,
  roles,
  expectPaired,
  content,
} from './__testUtils__/modelInput';

describe('buildModelInput: messages inserted into the run (IN-10)', () => {
  const extra = { context: [], tools: [tool()] };
  const text = (messages: ModelMessage[]) => messages.map(m => m.content);
  const step = (n: number, size = 400): ItemBody[] => [
    agentSays(`step ${n}`),
    call(`r${n}`, { step: n }),
    result(`r${n}`, 'ok', { output: { text: 'x'.repeat(size) } }),
  ];

  describe('the place of the message', () => {
    it('is after the answers of the call it was inserted next to', () => {
      const input = build([
        user('Q'),
        agentSays('looking'),
        call('c1', { step: 1 }),
        inserted('change course'),
        result('c1'),
      ]);
      expect(roles(input.messages)).toEqual([
        'user',
        'assistant',
        'tool',
        'user',
      ]);
      expect(input.messages[3]).toEqual({
        role: 'user',
        content: 'change course',
      });
      expectPaired(input.messages);
    });

    it('is after all the results of a step with two calls, when it comes between the results', () => {
      const input = build([
        user('Q'),
        agentSays('looking'),
        call('c1', { step: 1 }),
        call('c2', { step: 1, position: 1 }),
        result('c1'),
        inserted('change course'),
        result('c2'),
      ]);
      expect(roles(input.messages)).toEqual([
        'user',
        'assistant',
        'tool',
        'tool',
        'user',
      ]);
      expect(
        input.messages.filter(m => m.role === 'tool').map(m => m.callId),
      ).toEqual(['c1', 'c2']);
      expect(input.messages[4].content).toBe('change course');
      expectPaired(input.messages);
    });

    it('is after the results when it comes before both of them', () => {
      const input = build([
        user('Q'),
        call('c1', { step: 1 }),
        call('c2', { step: 1, position: 1 }),
        inserted('change course'),
        result('c1'),
        result('c2'),
        agentSays('next', 4),
      ]);
      expect(roles(input.messages)).toEqual([
        'user',
        'assistant',
        'tool',
        'tool',
        'user',
        'assistant',
      ]);
    });

    it('is after the answer "the call did not run" when its call has no result', () => {
      const input = build([
        user('Q'),
        call('c1', { step: 1 }),
        inserted('change course'),
      ]);
      expect(roles(input.messages)).toEqual([
        'user',
        'assistant',
        'tool',
        'user',
      ]);
      expectPaired(input.messages);
    });

    it('is sent as written, with no mark that it was inserted', () => {
      const input = build([user('Q'), inserted('also this')]);
      expect(input.messages[1]).toEqual({ role: 'user', content: 'also this' });
    });
  });

  describe('the causal order', () => {
    const marked = (n: number, mark: number): ItemBody[] => [
      agentSays(`step ${n}`, mark),
      call(`c${n}`, { step: n, readUpToSeq: mark }),
      result(`c${n}`),
    ];

    it('puts the message after the steps that did not read it and their results', () => {
      // 1 question, 2-4 step 1, 5-7 step 2, 8 inserted (during step 3), 9-11 step 3 read it
      const input = build([
        user('Q'),
        ...marked(1, 1),
        ...marked(2, 4),
        inserted('late'),
        ...marked(3, 8),
      ]);
      expect(text(input.messages)).toEqual([
        'Q',
        'step 1',
        expect.stringContaining('"status":"ok"'),
        'step 2',
        expect.stringContaining('"status":"ok"'),
        'late',
        'step 3',
        expect.stringContaining('"status":"ok"'),
      ]);
      expectPaired(input.messages);
    });

    it('puts a message that arrived while a step streamed after that step', () => {
      // 2 inserted while step 1 (3-5) streamed, read by step 2 (6)
      const input = build([
        user('Q'),
        inserted('during'),
        agentSays('step 1', 1),
        call('c1', { readUpToSeq: 1 }),
        result('c1'),
        agentSays('step 2', 5),
      ]);
      expect(text(input.messages).filter(t => !t.startsWith('{'))).toEqual([
        'Q',
        'step 1',
        'during',
        'step 2',
      ]);
    });

    it('puts a message that no step read last, after the results of all steps', () => {
      const input = build([
        user('Q'),
        ...marked(1, 1),
        inserted('waiting'),
        ...marked(2, 1),
      ]);
      const last = input.messages[input.messages.length - 1];
      expect(last).toEqual({ role: 'user', content: 'waiting' });
      expectPaired(input.messages);
    });

    it('keeps the order of seq for outputs with no mark (P1)', () => {
      const input = build([
        user('Q'),
        agentSays('a'),
        inserted('x'),
        agentSays('b'),
      ]);
      expect(text(input.messages)).toEqual(['Q', 'a', 'x', 'b']);
    });

    it('does not let a summary cover a message that moved behind an older seq', () => {
      const bodies: ItemBody[] = [
        user('Q'),
        ...marked(1, 1),
        ...marked(2, 4),
        inserted('late'),
        ...marked(3, 8),
      ];
      const items = log(...bodies);
      const found = planSummary(items, agent, extra, {
        tokenBudget: 1,
        keepRecentSteps: 1,
      });
      const late = items.find(
        i => i.kind === 'user_message' && i.text === 'late',
      );
      expect(found?.coversUpToSeq ?? 0).toBeLessThan(late!.seq);
      expect(found?.items.some(i => i.seq >= late!.seq) ?? false).toBe(false);
    });
  });

  describe('with a small budget', () => {
    const run = (): ItemBody[] => [
      user('old question'),
      agentSays('old answer'),
      user('the first message'),
      ...step(1),
      ...step(2),
      inserted('insert A'),
      ...step(3),
      ...step(4),
      inserted('insert B'),
      ...step(5),
      ...step(6),
    ];
    const small = { tokenBudget: 1, keepRecentSteps: 2 };

    it('keeps the first message and every inserted message as written, in order', () => {
      const input = buildModelInput(log(...run()), agent, extra, small);
      const texts = text(input.messages);
      const at = (t: string) => texts.indexOf(t);
      expect(at('the first message')).toBeGreaterThanOrEqual(0);
      expect(at('the first message')).toBeLessThan(at('insert A'));
      expect(at('insert A')).toBeLessThan(at('insert B'));
      expect(at('insert B')).toBeLessThan(at('step 6'));
      // The steps are left out, not the messages of the user.
      expect(texts).not.toContain('step 1');
      expect(texts).not.toContain('step 3');
      expect(texts).not.toContain('old question');
      expectPaired(input.messages);
    });

    it('keeps an inserted message that falls before the newest steps while the steps around it are left out', () => {
      const input = buildModelInput(log(...run()), agent, extra, small);
      const texts = text(input.messages);
      expect(texts).toContain('insert A');
      expect(texts).toContain(
        'Some earlier steps of this answer were left out.',
      );
      expect(
        input.messages.flatMap(m =>
          m.role === 'assistant' ? m.toolCalls.map(c => c.callId) : [],
        ),
      ).toEqual(['r5', 'r6']);
    });

    it('does not let a summary cover the first message or a message inserted after it', () => {
      // The question of this run is the last message that is not inserted.
      // The old answer is long text, which shortening cannot make smaller.
      const bodies = [
        user('old question'),
        agentSays('x'.repeat(3000)),
        ...run().slice(2),
      ];
      const first = log(...bodies).find(
        i => i.kind === 'user_message' && i.text === 'the first message',
      );
      const plan = planSummary(log(...bodies), agent, extra, {
        tokenBudget: 600,
        keepRecentSteps: 2,
      });
      expect(plan).toBeDefined();
      expect(plan!.coversUpToSeq).toBeLessThan(first!.seq);
      expect(plan!.items.every(i => i.seq < first!.seq)).toBe(true);
    });

    it('sends the summary, then the first message and the inserted messages as written', () => {
      const bodies = run();
      const first = log(...bodies).find(
        i => i.kind === 'user_message' && i.text === 'the first message',
      );
      const withSummary = log(...bodies, {
        kind: 'summary',
        coversUpToSeq: first!.seq - 1,
        text: 'S',
      });
      const input = buildModelInput(withSummary, agent, extra, small);
      const texts = text(input.messages);
      expect(texts[0]).toContain('S');
      expect(texts.slice(1, 3)).toEqual([
        'the first message',
        'Some earlier steps of this answer were left out.',
      ]);
      expect(texts).toEqual(expect.arrayContaining(['insert A', 'insert B']));
    });
  });

  describe('the boundary of a summary', () => {
    // The old answer is long text, which shortening cannot make smaller, so
    // the input needs a summary.
    const before: ItemBody[] = [
      user('old question'),
      agentSays('x'.repeat(3000)),
    ];
    const small = { tokenBudget: 600, keepRecentSteps: 1 };
    const fact = (callId: string) =>
      result(callId, 'ok', { output: { fact: 'FACT-42' } });

    // What the model reads of the old steps after the summary is written:
    // the request that writes it, and the input that follows it.
    function afterSummary(bodies: ItemBody[]) {
      const items = log(...bodies);
      const plan = planSummary(items, agent, extra, small);
      expect(plan).toBeDefined();
      const summaryInput = buildSummaryInput(plan!, small).messages[0].content;
      const input = buildModelInput(
        log(...bodies, {
          kind: 'summary',
          coversUpToSeq: plan!.coversUpToSeq,
          text: 'S',
        }),
        agent,
        extra,
        small,
      );
      return { plan: plan!, summaryInput, input };
    }

    const idsIn = (items: Item[], kind: 'tool_call' | 'tool_result') =>
      items.flatMap(i => (i.kind === kind ? [i.callId] : [])).sort();

    it('does not cover a call without its result when a message was inserted while the call ran', () => {
      // 3-6 a step of the previous run, 5 inserted while its call ran, 7-9
      // the step that read it, 10 the question of this run.
      const bodies: ItemBody[] = [
        ...before,
        agentSays('looking', 2),
        call('c1', { step: 2, readUpToSeq: 2 }),
        inserted('change course'),
        fact('c1'),
        agentSays('step 3', 6),
        call('c2', { step: 3, readUpToSeq: 6 }),
        result('c2'),
        user('next'),
      ];
      const { plan, summaryInput, input } = afterSummary(bodies);

      expect(idsIn(plan.items, 'tool_result')).toEqual(
        idsIn(plan.items, 'tool_call'),
      );
      // The result reaches the model: in the summary, or after it.
      const sent = input.messages.map(m => m.content).join('\n');
      expect(`${summaryInput}\n${sent}`).toContain('FACT-42');
      expectPaired(input.messages);
      expect(text(input.messages)).toEqual(
        expect.arrayContaining(['change course', 'next']),
      );
    });

    it('keeps a call with the record that it started when a message was inserted before that record', () => {
      // The run ended before the call wrote a result.
      const bodies: ItemBody[] = [
        ...before,
        agentSays('changing', 2),
        call('c1', { step: 2, readUpToSeq: 2, readOnly: false }),
        inserted('stop that'),
        started('c1'),
        agentSays('step 3', 6),
        user('next'),
      ];
      const { plan, input } = afterSummary(bodies);

      expect(plan.items.some(i => i.kind === 'tool_call')).toBe(false);
      const answer = input.messages.find(
        m => m.role === 'tool' && m.callId === 'c1',
      );
      expect(content(answer).status).toBe('unknown');
      expectPaired(input.messages);
    });

    it('still ends before an inserted message that came between two steps', () => {
      // 3-5 a whole step, 6 inserted after its result, 7-9 the step that
      // read it.
      const bodies: ItemBody[] = [
        ...before,
        agentSays('looking', 2),
        call('c1', { step: 2, readUpToSeq: 2 }),
        fact('c1'),
        inserted('change course'),
        agentSays('step 3', 6),
        call('c2', { step: 3, readUpToSeq: 6 }),
        result('c2'),
        user('next'),
      ];
      const { plan, summaryInput } = afterSummary(bodies);

      expect(plan.coversUpToSeq).toBe(5);
      expect(idsIn(plan.items, 'tool_call')).toEqual(['c1']);
      expect(summaryInput).toContain('FACT-42');
    });

    it('still ends before the first message of the run when a message was inserted while a call of the run ran', () => {
      const bodies: ItemBody[] = [
        ...before,
        user('the first message'),
        agentSays('looking', 3),
        call('c1', { step: 1, readUpToSeq: 3 }),
        inserted('change course'),
        fact('c1'),
        agentSays('step 2', 7),
        call('c2', { step: 2, readUpToSeq: 7 }),
        result('c2'),
        agentSays('step 3', 9),
      ];
      const { plan, input } = afterSummary(bodies);

      expect(plan.coversUpToSeq).toBe(2);
      expect(text(input.messages)).toEqual(
        expect.arrayContaining(['the first message', 'change course']),
      );
      expectPaired(input.messages);
    });
  });

  describe('a message that the model did not read in a run that has ended', () => {
    it('is not sent in the input of a later run', () => {
      const input = build([
        user('one'),
        agentSays('a', 1),
        inserted('never read'),
        user('two'),
      ]);
      expect(text(input.messages)).toEqual(['one', 'a', 'two']);
    });

    it('is not in the plan of a summary either', () => {
      const bodies: ItemBody[] = [
        user('one'),
        agentSays('a', 1),
        inserted('never read'),
        user('two'),
        ...Array.from({ length: 6 }, (_v, i) => step(i + 1)).flat(),
      ];
      const plan = planSummary(log(...bodies), agent, extra, {
        tokenBudget: 250,
        keepRecentSteps: 1,
      });
      expect(plan).toBeDefined();
      expect(plan!.items.map(i => (i as { text?: string }).text)).not.toContain(
        'never read',
      );
    });

    it('is sent in the run it was inserted into, where it is still to be read', () => {
      const input = build([
        user('one'),
        agentSays('a', 1),
        inserted('to be read'),
      ]);
      expect(text(input.messages)).toEqual(['one', 'a', 'to be read']);
    });

    it('is sent when the model had read it', () => {
      const input = build([
        user('one'),
        inserted('was read'),
        agentSays('a', 2),
        user('two'),
      ]);
      expect(text(input.messages)).toEqual(['one', 'was read', 'a', 'two']);
    });
  });

  it('builds the same input from a log of P1 (no delivery, no readUpToSeq)', () => {
    const input = build([
      user('one'),
      agentSays('a'),
      call('c1'),
      result('c1'),
      user('two'),
    ]);
    expect(roles(input.messages)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
    ]);
  });
});
