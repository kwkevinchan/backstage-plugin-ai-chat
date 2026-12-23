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

import { withoutLostInserts, withoutRetried } from './inputs';
import type { Item } from './item';
import {
  baseSystemPromptOf,
  buildSummaryInput,
  modelInputOf,
  modelInputOfRecord,
  planSummary,
  type ContextBudget,
} from './modelInput';
import { agent, budget } from './fixtures';

const wideBudget: ContextBudget = {
  ...budget,
  tokenBudget: 100_000,
  keepRecentSteps: 4,
};

let nextSeq = 1;
const resetSeq = () => {
  nextSeq = 1;
};
const item = <T extends Record<string, unknown>>(
  body: T,
  runId?: string,
): Item =>
  ({
    seq: nextSeq++,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...(runId !== undefined ? { runId } : {}),
    ...body,
  } as unknown as Item);

describe('withoutRetried and model input filtering', () => {
  beforeEach(resetSeq);

  it('filters retry copies, replaced agent_message, and same-step reasoning', () => {
    const items: Item[] = [
      item(
        { kind: 'user_message', text: 'What is CPU?', delivery: 'direct' },
        'r1',
      ),
      item(
        { kind: 'reasoning', text: 'step 1 reasoning', readUpToSeq: 1 },
        'r1',
      ),
      item(
        {
          kind: 'tool_call',
          callId: 'c1',
          toolId: 'demo:read',
          input: {},
          schemaHash: 'h',
          policy: 'allow',
          readOnly: true,
          step: 1,
          position: 0,
          readUpToSeq: 1,
        },
        'r1',
      ),
      item(
        { kind: 'tool_result', callId: 'c1', status: 'ok', output: { cpu: 4 } },
        'r1',
      ),
      item(
        { kind: 'reasoning', text: 'final answer reasoning', readUpToSeq: 4 },
        'r1',
      ), // seq 5
      item({ kind: 'agent_message', text: 'old answer', readUpToSeq: 4 }, 'r1'), // seq 6
      item(
        {
          kind: 'user_message',
          text: 'What is CPU?',
          delivery: 'direct',
          retry: { replacesSeq: 6 },
        },
        'r2',
      ),
    ];

    const filtered = withoutRetried(items);
    expect(filtered.map(i => i.seq)).toEqual([1, 2, 3, 4]);
  });

  it('handles two consecutive Retries: only one question and neither old answer', () => {
    const items: Item[] = [
      item({ kind: 'user_message', text: 'Q', delivery: 'direct' }, 'r1'), // 1
      item({ kind: 'agent_message', text: 'A1', readUpToSeq: 1 }, 'r1'), // 2
      item(
        {
          kind: 'user_message',
          text: 'Q',
          delivery: 'direct',
          retry: { replacesSeq: 2 },
        },
        'r2',
      ), // 3
      item({ kind: 'agent_message', text: 'A2', readUpToSeq: 3 }, 'r2'), // 4
      item(
        {
          kind: 'user_message',
          text: 'Q',
          delivery: 'direct',
          retry: { replacesSeq: 4 },
        },
        'r3',
      ), // 5
    ];

    const { input } = modelInputOf(
      items,
      agent,
      { context: [], tools: [] },
      wideBudget,
    );
    expect(input.messages).toEqual([{ role: 'user', content: 'Q' }]);
  });

  it('keeps reasoning signature from previous run tool step on Retry (Pitfall 2)', () => {
    const items: Item[] = [
      item(
        { kind: 'user_message', text: 'Check service', delivery: 'direct' },
        'r1',
      ), // 1
      item(
        {
          kind: 'reasoning',
          text: 'thinking...',
          readUpToSeq: 1,
          providerMetadata: { anthropic: { signature: 'sig-abc' } },
        },
        'r1',
      ), // 2
      item(
        {
          kind: 'tool_call',
          callId: 'c1',
          toolId: 'demo:read',
          input: {},
          schemaHash: 'h',
          policy: 'allow',
          readOnly: true,
          step: 1,
          position: 0,
          readUpToSeq: 1,
          providerMetadata: { gemini: { thoughtSignature: 'ts-1' } },
        },
        'r1',
      ), // 3
      item(
        {
          kind: 'tool_result',
          callId: 'c1',
          status: 'ok',
          output: { ok: true },
        },
        'r1',
      ), // 4
      // r1 failed on step 2 without producing an agent_message
      item(
        {
          kind: 'user_message',
          text: 'Check service',
          delivery: 'direct',
          retry: {},
        },
        'r2',
      ), // 5
    ];

    const { input } = modelInputOf(
      items,
      agent,
      { context: [], tools: [] },
      wideBudget,
    );
    const assistantMsg = input.messages.find(m => m.role === 'assistant');
    expect(assistantMsg).toBeDefined();
    if (assistantMsg && assistantMsg.role === 'assistant') {
      expect(assistantMsg.reasoning).toEqual({
        text: 'thinking...',
        providerMetadata: { anthropic: { signature: 'sig-abc' } },
      });
      expect(assistantMsg.toolCalls[0].providerMetadata).toEqual({
        gemini: { thoughtSignature: 'ts-1' },
      });
    }
  });

  it('applies withoutLostInserts before withoutRetried: unread insert dropped, insert read by replaced answer kept', () => {
    // Case 1: insert read only by replaced answer -> KEPT
    const readByOld: Item[] = [
      item({ kind: 'user_message', text: 'Q', delivery: 'direct' }, 'r1'), // 1
      item(
        { kind: 'user_message', text: 'extra context', delivery: 'inserted' },
        'r1',
      ), // 2
      item({ kind: 'agent_message', text: 'old answer', readUpToSeq: 2 }, 'r1'), // 3
      item(
        {
          kind: 'user_message',
          text: 'Q',
          delivery: 'direct',
          retry: { replacesSeq: 3 },
        },
        'r2',
      ), // 4
    ];
    const filteredRead = withoutRetried(withoutLostInserts(readByOld));
    expect(filteredRead.map(i => i.seq)).toEqual([1, 2]);

    resetSeq();
    // Case 2: unread insert from previous run -> DROPPED
    const unreadPrev: Item[] = [
      item({ kind: 'user_message', text: 'Q', delivery: 'direct' }, 'r1'), // 1
      item({ kind: 'agent_message', text: 'old answer', readUpToSeq: 1 }, 'r1'), // 2
      item(
        { kind: 'user_message', text: 'never read', delivery: 'inserted' },
        'r1',
      ), // 3
      item(
        {
          kind: 'user_message',
          text: 'Q',
          delivery: 'direct',
          retry: { replacesSeq: 2 },
        },
        'r2',
      ), // 4
    ];
    const filteredUnread = withoutRetried(withoutLostInserts(unreadPrev));
    expect(filteredUnread.map(i => i.seq)).toEqual([1]);
  });

  it('excludes replaced answers from summary planning and What the model saw (modelInputOfRecord)', () => {
    const big = 'word '.repeat(400);
    const items: Item[] = [
      item(
        { kind: 'user_message', text: 'Turn 1: ' + big, delivery: 'direct' },
        'r1',
      ), // 1
      item(
        {
          kind: 'agent_message',
          text: 'SUPERSEDED_ANSWER_1 ' + big,
          readUpToSeq: 1,
        },
        'r1',
      ), // 2
      item(
        {
          kind: 'user_message',
          text: 'Turn 1: ' + big,
          delivery: 'direct',
          retry: { replacesSeq: 2 },
        },
        'r2',
      ), // 3
      item(
        { kind: 'agent_message', text: 'NEW_ANSWER_1 ' + big, readUpToSeq: 3 },
        'r2',
      ), // 4
      item({ kind: 'user_message', text: 'Turn 2', delivery: 'direct' }, 'r3'), // 5
      item({ kind: 'agent_message', text: 'Answer 2', readUpToSeq: 5 }, 'r3'), // 6
      item({ kind: 'user_message', text: 'Turn 3', delivery: 'direct' }, 'r4'), // 7
    ];

    const tightBudget: ContextBudget = {
      ...budget,
      tokenBudget: 600,
      keepRecentSteps: 1,
    };

    const plan = planSummary(
      items,
      agent,
      { context: [], tools: [] },
      tightBudget,
    );
    expect(plan).toBeDefined();
    if (plan) {
      const summaryInput = buildSummaryInput(plan, tightBudget);
      const allText = summaryInput.messages.map(m => m.content).join(' ');
      expect(allText).toContain('NEW_ANSWER_1');
      expect(allText).not.toContain('SUPERSEDED_ANSWER_1');
    }

    const { layout } = modelInputOf(
      items,
      agent,
      { context: [], tools: [] },
      wideBudget,
    );
    const reconstructed = modelInputOfRecord(items, {
      system: baseSystemPromptOf(agent),
      instructions: [],
      tools: [],
      layout,
    });
    const sawText = reconstructed.messages.map(m => m.content).join(' ');
    expect(sawText).toContain('NEW_ANSWER_1');
    expect(sawText).not.toContain('SUPERSEDED_ANSWER_1');
  });
});
