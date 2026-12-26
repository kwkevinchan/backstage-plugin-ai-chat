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
import { buildSummaryInput, planSummary } from './modelInput';
import {
  agent,
  agentSays,
  call,
  inserted,
  log,
  reasons,
  result,
  tool,
  user,
} from './__testUtils__/items';
import {
  trimmedPartsOf,
  build,
  expectPaired,
  longLog,
  sizeOf,
  buildWith,
} from './__testUtils__/modelInput';

describe('buildModelInput: the reasoning of the model (D-33)', () => {
  const SECRET = 'reasoning the model must not read again';
  const META = { anthropic: { signature: 'sig-opaque' } };

  /**
   * The same log with the reasoning of every step before its text or its
   * calls, as `callModel` writes it, with the mark of the step.
   */
  function withReasoning(bodies: ItemBody[]): ItemBody[] {
    const out: ItemBody[] = [];
    bodies.forEach((body, index) => {
      const before = bodies[index - 1];
      const startsStep =
        body.kind === 'agent_message' ||
        (body.kind === 'tool_call' &&
          before?.kind !== 'agent_message' &&
          before?.kind !== 'tool_call');
      if (startsStep) {
        const mark = (body as { readUpToSeq?: number }).readUpToSeq;
        out.push(reasons(SECRET, mark));
      }
      out.push(body);
    });
    return out;
  }

  it('sends the current turn reasoning and opaque providerMetadata with the assistant message', () => {
    const input = build([
      user('question'),
      reasons('think first', 1, META),
      call('c1', { readUpToSeq: 1 }),
      result('c1'),
    ]);
    const assistant = input.messages.find(m => m.role === 'assistant');
    expect(assistant).toMatchObject({
      role: 'assistant',
      reasoning: { text: 'think first', providerMetadata: META },
      toolCalls: [{ callId: 'c1' }],
    });
    expectPaired(input.messages);
  });

  it('does not send reasoning of an earlier turn after a new user message', () => {
    const bodies = [
      user('first'),
      reasons(SECRET, 1, META),
      agentSays('old answer', 1),
      user('second'),
      agentSays('new answer', 4),
    ];
    const input = build(bodies);
    expect(JSON.stringify(input)).not.toContain(SECRET);
    expect(JSON.stringify(input)).not.toContain('sig-opaque');
    const assistants = input.messages.filter(m => m.role === 'assistant');
    expect(assistants).toHaveLength(2);
    expect(assistants[0].reasoning).toBeUndefined();
    expect(assistants[1].reasoning).toBeUndefined();
  });

  it('does not send earlier-turn reasoning for any budget', () => {
    const bodies = [...longLog(6), user('next question'), agentSays('now', 22)];
    const reasoned = [
      ...withReasoning(longLog(6)),
      user('next question'),
      agentSays('now', 22),
    ];
    expect(reasoned.filter(b => b.kind === 'reasoning')).toHaveLength(7);
    const whole = sizeOf(buildWith(bodies, 1_000_000));
    for (const tokenBudget of [1_000_000, whole, whole - 450, whole / 2, 50]) {
      const input = buildWith(reasoned, tokenBudget);
      expect(JSON.stringify(input)).not.toContain(SECRET);
    }
  });

  it('gives the same trimmed parts with and without earlier-turn reasoning', () => {
    const bodies = [...longLog(6), user('next question'), agentSays('now', 22)];
    const reasoned = [
      ...withReasoning(longLog(6)),
      user('next question'),
      agentSays('now', 22),
    ];
    const whole = sizeOf(buildWith(bodies, 1_000_000));
    const parts = (b: ItemBody[]) =>
      trimmedPartsOf(
        log(...b),
        agent,
        { context: [], tools: [tool()] },
        { tokenBudget: whole / 2, keepRecentSteps: 2 },
      );
    expect(parts(reasoned)).toEqual(parts(bodies));
  });

  it('sends same-turn reasoning when there are inserted messages and calls of one step', () => {
    const reasoned = [
      user('one'),
      inserted('read by the first step'),
      reasons('step thought', 2, META),
      agentSays('a', 2),
      call('c1', { readUpToSeq: 2 }),
      call('c2', { position: 1, readUpToSeq: 2 }),
      result('c1'),
      result('c2'),
      inserted('not read yet'),
    ];
    const input = build(reasoned);
    expectPaired(input.messages);
    const assistant = input.messages.find(m => m.role === 'assistant');
    expect(assistant).toMatchObject({
      role: 'assistant',
      content: 'a',
      reasoning: { text: 'step thought', providerMetadata: META },
    });
  });

  it('is not sent in the request of a summary', () => {
    const extra = { context: [], tools: [tool()] };
    const limit = { tokenBudget: 700, keepRecentSteps: 3 };
    const plan = (bodies: ItemBody[]) =>
      planSummary(log(...bodies, user('next')), agent, extra, limit);
    const bodies = longLog(10);
    const without = plan(bodies);
    const reasoned = plan(withReasoning(bodies));
    expect(without).toBeDefined();
    expect(reasoned).toBeDefined();
    const request = buildSummaryInput(reasoned!, limit);
    expect(request).toEqual(buildSummaryInput(without!, limit));
    expect(JSON.stringify(request)).not.toContain(SECRET);
  });
});
