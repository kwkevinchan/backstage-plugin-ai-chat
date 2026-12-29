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

import { t } from '../__testUtils__/translation';
import { partitionWorkSteps, workStepsSummary } from './workSteps';

describe('partitionWorkSteps', () => {
  it('does not group a message with no tool calls', () => {
    const result = partitionWorkSteps([
      { type: 'reasoning', text: 'thinking' },
      { type: 'text', text: 'Final answer' },
    ]);
    expect(result.stepIndices).toEqual([]);
    expect(result.beforeIndices).toEqual([0, 1]);
    expect(result.afterIndices).toEqual([]);
  });

  it('does not group a single bare tool call with no transitional text or reasoning', () => {
    const result = partitionWorkSteps([
      { type: 'tool-call', result: { ok: true } },
      { type: 'text', text: 'Done.' },
    ]);
    expect(result.stepIndices).toEqual([]);
    expect(result.beforeIndices).toEqual([0, 1]);
    expect(result.toolCallCount).toBe(1);
    expect(result.hasFinalText).toBe(true);
  });

  it('groups transitional text and a tool call before the final answer', () => {
    const result = partitionWorkSteps([
      { type: 'data' },
      { type: 'text', text: 'Let me check the catalog first...' },
      { type: 'tool-call', result: { items: [] } },
      { type: 'text', text: 'Here is the summary.' },
    ]);
    expect(result.beforeIndices).toEqual([0]);
    expect(result.stepIndices).toEqual([1, 2]);
    expect(result.afterIndices).toEqual([3]);
    expect(result.toolCallCount).toBe(1);
    expect(result.hasFinalText).toBe(true);
    expect(result.hasPendingApproval).toBe(false);
  });

  it('groups multiple tool calls, reasoning, and transitional prose up to the last tool call', () => {
    const result = partitionWorkSteps([
      { type: 'reasoning', text: 'Plan: query catalog then workflows.' },
      { type: 'text', text: 'Checking catalog...' },
      { type: 'tool-call', result: { found: true } },
      { type: 'text', text: 'Now checking Temporal...' },
      { type: 'tool-call', result: { status: 'RUNNING' } },
      { type: 'text', text: 'Everything is healthy.' },
    ]);
    expect(result.beforeIndices).toEqual([]);
    expect(result.stepIndices).toEqual([0, 1, 2, 3, 4]);
    expect(result.afterIndices).toEqual([5]);
    expect(result.toolCallCount).toBe(2);
    expect(result.hasFinalText).toBe(true);
    expect(result.hasPendingApproval).toBe(false);
  });

  it('detects a pending approval card inside the work steps', () => {
    const result = partitionWorkSteps([
      { type: 'text', text: 'I will restart payments.' },
      { type: 'tool-call', approval: { id: 'c1' } },
    ]);
    expect(result.stepIndices).toEqual([0, 1]);
    expect(result.hasPendingApproval).toBe(true);
    expect(result.hasFinalText).toBe(false);
  });

  it('treats an already decided or completed approval call as not pending', () => {
    const result = partitionWorkSteps([
      { type: 'text', text: 'Restarting payments.' },
      {
        type: 'tool-call',
        approval: { id: 'c1', approved: true },
        result: { ok: true },
      },
      { type: 'text', text: 'Payments restarted.' },
    ]);
    expect(result.hasPendingApproval).toBe(false);
    expect(result.hasFinalText).toBe(true);
  });
});

describe('workStepsSummary', () => {
  it('formats singular and plural labels for running and completed states', () => {
    expect(workStepsSummary(t, 1, true)).toBe('Working (1 tool call)');
    expect(workStepsSummary(t, 3, true)).toBe('Working (3 tool calls)');
    expect(workStepsSummary(t, 1, false)).toBe('Worked for 1 tool call');
    expect(workStepsSummary(t, 3, false)).toBe('Worked for 3 tool calls');
  });
});
