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

import fc from 'fast-check';
import type { AgentDefinition } from '../agent';
import type { Item } from '../item';
import { buildModelInput } from '../__testUtils__/modelInput';

const SEED = 20261209;
const NOW = '2026-01-01T00:00:00.000Z';

const AGENT: AgentDefinition = {
  id: 'prop-agent',
  title: 'Prop Agent',
  systemPrompt: 'You are a test agent.',
};

type TurnSpec = {
  userText: string;
  steps: {
    agentText: string;
    toolCalls: { toolId: string; outputSize: number }[];
  }[];
};

function materializeLog(turns: readonly TurnSpec[]): {
  items: Item[];
  callRunId: Map<string, string>;
} {
  const items: Item[] = [];
  const callRunId = new Map<string, string>();
  let seq = 1;
  let callCounter = 1;

  turns.forEach((turn, turnIdx) => {
    const runId = `run-${turnIdx + 1}`;
    items.push({
      seq: seq++,
      sessionId: 'sess-1',
      createdAt: NOW,
      runId,
      kind: 'user_message',
      text: turn.userText,
    });

    turn.steps.forEach((step, stepIdx) => {
      const stepNum = stepIdx + 1;
      if (step.agentText.length > 0) {
        items.push({
          seq: seq++,
          sessionId: 'sess-1',
          createdAt: NOW,
          runId,
          kind: 'agent_message',
          text: step.agentText,
        });
      }
      const callIds: string[] = [];
      step.toolCalls.forEach((tc, pos) => {
        const callId = `call-${callCounter++}`;
        callIds.push(callId);
        callRunId.set(callId, runId);
        items.push({
          seq: seq++,
          sessionId: 'sess-1',
          createdAt: NOW,
          runId,
          kind: 'tool_call',
          callId,
          toolId: tc.toolId,
          input: { idx: pos },
          schemaHash: 'h1',
          readOnly: true,
          policy: 'allow',
          step: stepNum,
          position: pos,
        });
      });
      step.toolCalls.forEach((tc, pos) => {
        items.push({
          seq: seq++,
          sessionId: 'sess-1',
          createdAt: NOW,
          runId,
          kind: 'tool_result',
          callId: callIds[pos],
          status: 'ok',
          output: 'x'.repeat(tc.outputSize),
        });
      });
    });
  });

  return { items, callRunId };
}

describe('buildModelInput context compaction property-based invariants', () => {
  const turnArb: fc.Arbitrary<TurnSpec> = fc.record({
    userText: fc.stringMatching(/^[a-z0-9 ]{1,20}$/),
    steps: fc.array(
      fc.record({
        agentText: fc.stringMatching(/^[a-z0-9 ]{0,25}$/),
        toolCalls: fc.array(
          fc.record({
            toolId: fc.constantFrom('catalog:get', 'search:query', 'k8s:list'),
            outputSize: fc.integer({ min: 5, max: 300 }),
          }),
          { minLength: 0, maxLength: 3 },
        ),
      }),
      { minLength: 1, maxLength: 3 },
    ),
  });

  it('always preserves paired tool_call / tool_result ordering and never merges calls across runIds', () => {
    fc.assert(
      fc.property(
        fc.array(turnArb, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 60, max: 4000 }),
        fc.integer({ min: 1, max: 4 }),
        (turns, tokenBudget, keepRecentSteps) => {
          const { items, callRunId } = materializeLog(turns);
          const input = buildModelInput(
            items,
            AGENT,
            { tools: [], context: [] },
            { tokenBudget, keepRecentSteps },
          );

          const msgs = input.messages;
          const violations: string[] = [];
          let idx = 0;
          while (idx < msgs.length) {
            const msg = msgs[idx];
            if (
              msg.role === 'assistant' &&
              msg.toolCalls &&
              msg.toolCalls.length > 0
            ) {
              // All tool calls in one assistant message must belong to the same runId
              const runIds = new Set(
                msg.toolCalls.map(tc => callRunId.get(tc.callId)),
              );
              if (runIds.size !== 1) {
                violations.push(
                  `idx ${idx}: mixed runIds (${Array.from(runIds).join(',')})`,
                );
              }

              // Immediately following messages must be the exact matching tool results
              const expectedIds = msg.toolCalls.map(tc => tc.callId);
              const actualIds: string[] = [];
              for (let j = 0; j < expectedIds.length; j += 1) {
                const next = msgs[idx + 1 + j];
                if (!next) {
                  violations.push(`idx ${idx + 1 + j}: missing tool message`);
                } else if (next.role !== 'tool') {
                  violations.push(
                    `idx ${idx + 1 + j}: expected role 'tool', got '${
                      next.role
                    }'`,
                  );
                } else {
                  actualIds.push(next.callId);
                }
              }
              if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
                violations.push(
                  `idx ${idx}: tool result ids ${JSON.stringify(
                    actualIds,
                  )} !== ${JSON.stringify(expectedIds)}`,
                );
              }
              idx += 1 + expectedIds.length;
            } else {
              // No stray orphaned tool message without a preceding assistant toolCalls
              if (msg.role === 'tool') {
                violations.push(
                  `idx ${idx}: orphaned tool message ${msg.callId}`,
                );
              }
              idx += 1;
            }
          }
          expect(violations).toEqual([]);
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});
