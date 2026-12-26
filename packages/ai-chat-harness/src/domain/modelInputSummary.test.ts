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
  buildSummaryInput,
  estimateTokens,
  planSummary,
  SUMMARY_PROMPT,
} from './modelInput';
import {
  agent,
  agentSays,
  call,
  log,
  result,
  tool,
  user,
} from './__testUtils__/items';
import {
  buildModelInput,
  longLog,
  sizeOf,
  buildWith,
} from './__testUtils__/modelInput';

describe('buildModelInput: a summary', () => {
  const sum = (coversUpToSeq: number, text = 'what happened'): ItemBody => ({
    kind: 'summary',
    coversUpToSeq,
    text,
  });

  it('replaces the items it covers and comes first', () => {
    // seq: 1 user, 2 text, 3 call, 4 result, 5 text, 6 call, 7 result, 8 summary
    const input = buildWith(
      [
        user('old question'),
        agentSays('old'),
        call('c1', { step: 1 }),
        result('c1'),
        agentSays('newer'),
        call('c2', { step: 2 }),
        result('c2'),
        sum(4),
      ],
      1_000_000,
    );
    expect(input.messages.map(m => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
    ]);
    expect(input.messages[0].content).toContain('what happened');
    expect(input.messages[1]).toMatchObject({ content: 'newer' });
    expect(JSON.stringify(input)).not.toContain('old question');
  });

  it('uses the newest summary only', () => {
    const input = buildWith(
      [
        user('q'),
        agentSays('a'),
        sum(1, 'first'),
        agentSays('b'),
        sum(3, 'second'),
      ],
      1_000_000,
    );
    const text = input.messages.map(m => m.content).join('\n');
    expect(text).toContain('second');
    expect(text).not.toContain('first');
    expect(input.messages.map(m => m.content)).toEqual([
      expect.stringContaining('second'),
      'b',
    ]);
  });

  it('gives the same input for the whole log and for the log from the summary on', () => {
    const bodies = [...longLog(8), sum(12, 'the first four steps')];
    const items = log(...bodies);
    const limit = { tokenBudget: 800, keepRecentSteps: 2 };
    const extra = { context: [], tools: [tool()] };
    const whole = buildModelInput(items, agent, extra, limit);
    const tail = buildModelInput(
      items.filter(item => item.seq > 12),
      agent,
      extra,
      limit,
    );
    expect(tail).toEqual(whole);
  });

  it('counts the summary in the size and keeps it when old steps are left out', () => {
    const bodies = [...longLog(10), sum(4, 'S'.repeat(40))];
    const input = buildWith(bodies, 600, 2);
    expect(input.messages[0].content).toContain('S'.repeat(40));
    expect(sizeOf(input)).toBeLessThanOrEqual(600);
  });
});

describe('planSummary', () => {
  const extra = { context: [], tools: [tool()] };
  const plan = (bodies: ItemBody[], tokenBudget: number, keep = 2) =>
    // A new question comes last, as it does when the loop is about to run.
    planSummary(log(...bodies, user('next')), agent, extra, {
      tokenBudget,
      keepRecentSteps: keep,
    });

  it('says nothing while the input fits', () => {
    expect(plan(longLog(10), 1_000_000)).toBeUndefined();
  });

  it('says nothing when shortening the old outputs is enough', () => {
    const bodies = longLog(10);
    const whole = sizeOf(buildWith(bodies, 1_000_000));
    expect(plan(bodies, whole - 450)).toBeUndefined();
  });

  it('says nothing when there is no step older than the newest ones', () => {
    expect(plan(longLog(2), 10, 3)).toBeUndefined();
    expect(plan(longLog(10), 10, 20)).toBeUndefined();
  });

  it('covers every item before the newest steps, and only those', () => {
    // seq: 1 user, then 3 items per step (text, call, result): step n starts at
    // 3n-1. The newest 3 steps (9, 10 and the answer) start at 3*9-1 = 26.
    const found = plan(longLog(10), 700, 3);
    expect(found?.coversUpToSeq).toBe(25);
    expect(found?.items.map(i => i.seq)).toEqual(
      Array.from({ length: 25 }, (_v, i) => i + 1),
    );
    expect(found?.previousSummary).toBeUndefined();
  });

  it('starts after the previous summary and carries its text', () => {
    // 1 + 30 items, a summary of the first 13 (the question and four steps).
    const bodies: ItemBody[] = [
      ...longLog(10),
      { kind: 'summary', coversUpToSeq: 13, text: 'so far' },
    ];
    const found = plan(bodies, 500, 2);
    expect(found?.previousSummary).toBe('so far');
    expect(found?.coversUpToSeq).toBe(28);
    expect(found?.items[0].seq).toBe(14);
    expect(found?.items.every(item => item.kind !== 'summary')).toBe(true);
    expect(found?.items[found.items.length - 1].seq).toBe(28);
  });

  it('does not cut a step in two: the plan ends where a step begins', () => {
    const bodies: ItemBody[] = [
      user(),
      agentSays('1'),
      call('c1', { step: 1 }),
      call('c2', { step: 1, position: 1 }),
      result('c1', 'ok', { output: { t: 'x'.repeat(500) } }),
      result('c2', 'ok', { output: { t: 'x'.repeat(500) } }),
      agentSays('2'),
      call('c3', { step: 2 }),
      result('c3'),
    ];
    const found = plan(bodies, 100, 1);
    expect(found?.coversUpToSeq).toBe(6);
  });
});

describe('buildSummaryInput', () => {
  const items = log(
    user('Which workflows failed?'),
    agentSays('Let me check.'),
    call('c1', {
      toolId: 'temporal:list-workflows',
      input: { status: 'failed' },
    }),
    result('c1', 'ok', { output: { ids: ['wf-1'] } }),
  );
  const limit = { tokenBudget: 24000, keepRecentSteps: 2 };

  it('asks for a summary with no tools, in one user message', () => {
    const input = buildSummaryInput({ coversUpToSeq: 4, items }, limit);
    expect(input.system).toBe(SUMMARY_PROMPT);
    expect(input.tools).toEqual([]);
    expect(input.messages).toHaveLength(1);
    const text = input.messages[0].content;
    expect(input.messages[0].role).toBe('user');
    expect(text).toContain('User: Which workflows failed?');
    expect(text).toContain('Agent: Let me check.');
    expect(text).toContain(
      'Agent called temporal:list-workflows with {"status":"failed"}',
    );
    expect(text).toContain('Result of temporal:list-workflows');
    expect(text).toContain('wf-1');
  });

  it('puts the previous summary first', () => {
    const input = buildSummaryInput(
      { coversUpToSeq: 4, previousSummary: 'earlier facts', items },
      limit,
    );
    expect(
      input.messages[0].content.startsWith('Summary so far:\nearlier facts'),
    ).toBe(true);
  });

  it('cuts a long tool output', () => {
    const big = log(
      user(),
      call('c1'),
      result('c1', 'ok', { output: { text: 'z'.repeat(5000) } }),
    );
    const text = buildSummaryInput({ coversUpToSeq: 3, items: big }, limit)
      .messages[0].content;
    expect(text).toContain('[cut]');
    expect(text.length).toBeLessThan(2500);
  });

  it('keeps the newest part when the text is over the budget', () => {
    const many = log(
      ...Array.from({ length: 100 }, (_v, i) =>
        user(`message ${i} ${'w'.repeat(200)}`),
      ),
    );
    const input = buildSummaryInput(
      { coversUpToSeq: 100, items: many },
      { tokenBudget: 1200, keepRecentSteps: 2 },
    );
    const text = input.messages[0].content;
    expect(text).toContain('[The earlier part is left out.]');
    expect(text).toContain('message 99');
    expect(text).not.toContain('message 0 ');
    expect(
      estimateTokens(SUMMARY_PROMPT) + estimateTokens(text),
    ).toBeLessThanOrEqual(1300);
  });
});

describe('planSummary: when a summary cannot help', () => {
  it('makes no summary when the parts that stay are over the budget already', () => {
    // 10 steps of 20000 characters; the newest 6 are 30000 tokens by themselves.
    const bodies: ItemBody[] = [user('q')];
    for (let i = 1; i <= 10; i++) {
      bodies.push(
        agentSays(`s${i}`),
        call(`c${i}`, { step: i }),
        result(`c${i}`, 'ok', { output: { text: 'x'.repeat(20000) } }),
      );
    }
    const found = planSummary(
      log(...bodies),
      agent,
      { context: [], tools: [tool()] },
      { tokenBudget: 24000, keepRecentSteps: 6 },
    );
    expect(found).toBeUndefined();
  });

  it('makes one when the room for a summary is there', () => {
    const bodies = longLog(10);
    const found = planSummary(
      log(...bodies, user('next')),
      agent,
      { context: [], tools: [tool()] },
      { tokenBudget: 600, keepRecentSteps: 2 },
    );
    expect(found).toBeDefined();
  });
});
