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

import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  deriveChildExecutionPlan,
  type DeriveChildPlanInput,
  HARD_MAX_DELEGATION_DEPTH,
  HARD_MAX_DELEGATION_STEPS,
} from './delegationSubPlan';

const parentPlan: ExecutionPlan = {
  goal: 'Investigate and fix service error',
  steps: [
    { id: 's1', title: 'Inspect logs', dod: 'Root cause found' },
    { id: 's2', title: 'Open fix', dod: 'Patch prepared' },
  ],
  allowedTools: ['catalog:read', 'github:read', 'github:write'],
  directWriteTools: ['github:write'],
  budget: {
    maxTotalTokens: 10_000,
    maxToolCalls: 10,
    maxSteps: 6,
    maxWallClockSeconds: 600,
  },
  ttlSeconds: 600,
};

function makeChain(
  overrides?: Partial<DeriveChildPlanInput['chain']>,
): DeriveChildPlanInput['chain'] {
  return {
    maxTotalTokens: 10_000,
    maxToolCalls: 10,
    maxSteps: 6,
    maxWallClockSeconds: 600,
    usedTotalTokens: 2_000,
    usedToolCalls: 3,
    usedSteps: 2,
    expiresAt: '2026-06-15T10:10:00.000Z',
    ...overrides,
  };
}

describe('deriveChildExecutionPlan', () => {
  const nowIso = '2026-06-15T10:02:00.000Z';

  it('derives a narrowed child subset within parent bounds', () => {
    const result = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: HARD_MAX_DELEGATION_DEPTH,
      maxStepsPerChain: HARD_MAX_DELEGATION_STEPS,
      nowIso,
      stepIds: ['s1'],
      requestedAllowedTools: ['catalog:read'],
      requestedDirectWriteTools: [],
      requestedExpiresAt: '2026-06-15T10:07:00.000Z',
      goal: 'Read catalog entry',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.steps).toEqual([parentPlan.steps[0]]);
    expect(result.plan.allowedTools).toEqual(['catalog:read']);
    expect(result.plan.directWriteTools).toEqual([]);
    expect(result.plan.ttlSeconds).toBe(300);
    expect(result.plan.budget.maxTotalTokens).toBe(8_000);
    expect(result.plan.budget.maxToolCalls).toBe(7);
    expect(result.plan.budget.maxSteps).toBe(4);
  });

  it('rejects depth exceeding the hard limit of 2', () => {
    const result = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 2,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 5,
      maxStepsPerChain: HARD_MAX_DELEGATION_STEPS,
      nowIso,
      stepIds: ['s1'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/depth/i);
  });

  it('keeps the parent depth on redispatch and still bounds it by the step limit', () => {
    const atMaxDepth = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 2,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain({ usedSteps: 9, maxSteps: 10 }),
      maxDepth: 2,
      maxStepsPerChain: HARD_MAX_DELEGATION_STEPS,
      nowIso,
      stepIds: ['s1'],
      redispatch: true,
    });
    expect(atMaxDepth.ok).toBe(true);

    const exhausted = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 2,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain({ usedSteps: 10, maxSteps: 10 }),
      maxDepth: 2,
      maxStepsPerChain: HARD_MAX_DELEGATION_STEPS,
      nowIso,
      stepIds: ['s1'],
      redispatch: true,
    });
    expect(exhausted.ok).toBe(false);
    if (exhausted.ok) return;
    expect(exhausted.reason).toMatch(/step limit/i);
  });

  it('rejects step 11 when chain usedSteps reaches the hard cap of 10', () => {
    const result = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain({ maxSteps: 20, usedSteps: 10 }),
      maxDepth: HARD_MAX_DELEGATION_DEPTH,
      maxStepsPerChain: 20,
      nowIso,
      stepIds: ['s1'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/step/i);
  });

  it('rejects tools, direct writes, steps, expiry, and budgets that exceed the parent', () => {
    const badTool = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 2,
      maxStepsPerChain: 10,
      nowIso,
      requestedAllowedTools: ['admin:delete'],
    });
    expect(badTool.ok).toBe(false);

    const badDirectWrite = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 2,
      maxStepsPerChain: 10,
      nowIso,
      requestedDirectWriteTools: ['github:read'],
    });
    expect(badDirectWrite.ok).toBe(false);

    const badStep = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 2,
      maxStepsPerChain: 10,
      nowIso,
      stepIds: ['unknown-step'],
    });
    expect(badStep.ok).toBe(false);

    const badExpiry = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 2,
      maxStepsPerChain: 10,
      nowIso,
      requestedExpiresAt: '2026-06-15T12:00:00.000Z',
    });
    expect(badExpiry.ok).toBe(false);

    const badBudget = deriveChildExecutionPlan({
      parentPlan,
      parentDepth: 0,
      parentExpiresAt: '2026-06-15T10:10:00.000Z',
      chain: makeChain(),
      maxDepth: 2,
      maxStepsPerChain: 10,
      nowIso,
      requestedBudget: { maxTotalTokens: 99_999 },
    });
    expect(badBudget.ok).toBe(false);
  });
});
