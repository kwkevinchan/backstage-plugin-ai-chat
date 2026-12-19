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
  evaluateAutoApproveEligibility,
  isDynamicStepLinkedToOpenDod,
  matchesToolPattern,
  narrowPlanForChild,
  sanitizeAndClampPlan,
  type DraftAvailableTool,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
} from './delegationPlan';

const UPPER_BOUND: PlanUpperBoundTemplate = {
  allowedTools: ['catalog:*', 'jira:add-comment', 'github:create-pr'],
  directWriteTools: ['jira:add-comment'],
  maxPlanTtlSeconds: 7200,
  budget: {
    maxTotalTokens: 50_000,
    maxToolCalls: 20,
    maxSteps: 6,
    maxWallClockSeconds: 3600,
  },
};

const AUTO_APPROVE: PlanAutoApproveTemplate = {
  allowedTools: ['catalog:get-entity', 'jira:add-comment'],
  directWriteTools: ['jira:add-comment'],
  maxPlanTtlSeconds: 3600,
  maxBudget: {
    maxTotalTokens: 20_000,
    maxToolCalls: 10,
    maxSteps: 5,
    maxWallClockSeconds: 1800,
  },
};

const AVAILABLE_TOOLS: DraftAvailableTool[] = [
  { id: 'catalog:get-entity', readOnly: true },
  { id: 'catalog:list-entities', readOnly: true },
  { id: 'jira:add-comment', readOnly: false, category: 'comment' },
  { id: 'github:create-pr', readOnly: false, category: 'pr' },
  { id: 'github:merge-pr', readOnly: false, category: 'merge' },
];

describe('delegationPlan domain rules', () => {
  it('matches exact tool ids and wildcard prefixes', () => {
    expect(matchesToolPattern('catalog:get-entity', '*')).toBe(true);
    expect(matchesToolPattern('catalog:get-entity', 'catalog:*')).toBe(true);
    expect(matchesToolPattern('github:get-pr', 'catalog:*')).toBe(false);
    expect(matchesToolPattern('catalog:get-entity', 'catalog:get-entity')).toBe(
      true,
    );
  });

  it('clamps drafted plans against deny lists, policy denials, upperBound, and hard step caps', () => {
    const plan = sanitizeAndClampPlan(
      {
        goal: 'Inspect service and comment on ticket',
        steps: Array.from({ length: 12 }, (_, idx) => ({
          id: `s${idx + 1}`,
          title: `Step ${idx + 1}`,
          dod: `DoD ${idx + 1}`,
        })),
        allowedTools: [
          'catalog:get-entity',
          'catalog:list-entities',
          'jira:add-comment',
          'github:merge-pr',
          'unknown:tool',
        ],
        directWriteTools: [
          'jira:add-comment',
          'github:create-pr',
          'github:merge-pr',
        ],
        budget: {
          maxTotalTokens: 999_999,
          maxToolCalls: 999,
          maxSteps: 50,
          maxWallClockSeconds: 99_999,
        },
        ttlSeconds: 99_999,
      },
      {
        upperBound: UPPER_BOUND,
        availableTools: AVAILABLE_TOOLS,
        delegationDeny: ['catalog:list-entities'],
        policyDeniedToolIds: new Set(['github:merge-pr']),
        maxStepsPerChain: 5,
        defaultPlanTtlSeconds: 3600,
      },
    );

    expect(plan.allowedTools).toEqual([
      'catalog:get-entity',
      'jira:add-comment',
    ]);
    expect(plan.directWriteTools).toEqual(['jira:add-comment']);
    expect(plan.steps).toHaveLength(5);
    expect(plan.budget).toEqual({
      maxTotalTokens: 50_000,
      maxToolCalls: 20,
      maxSteps: 5,
      maxWallClockSeconds: 3600,
    });
    expect(plan.ttlSeconds).toBe(7200);
  });

  describe('evaluateAutoApproveEligibility (all five conditions)', () => {
    const basePlan: ExecutionPlan = {
      goal: 'Check entity and post comment',
      steps: [{ id: 'step-1', title: 'Read entity', dod: 'Entity loaded' }],
      allowedTools: ['catalog:get-entity', 'jira:add-comment'],
      directWriteTools: ['jira:add-comment'],
      budget: {
        maxTotalTokens: 19_999,
        maxToolCalls: 9,
        maxSteps: 4,
        maxWallClockSeconds: 1799,
      },
      ttlSeconds: 3600,
    };

    const baseInput = {
      plan: basePlan,
      origin: 'isolated_user_turn_draft' as const,
      hasAutoApprovePermission: true,
      sessionAutoApproveDelegation: true,
      autoApproveTemplate: AUTO_APPROVE,
      availableTools: AVAILABLE_TOOLS,
      toolCategories: { 'jira:add-comment': 'comment' },
      hasRecentCircuitBreakerTrip: false,
    };

    it('approves automatically only when all five conditions hold', () => {
      const result = evaluateAutoApproveEligibility(baseInput);
      expect(result).toEqual({ eligible: true, skippedReasons: [] });
    });

    it('fails when condition 1 (isolated origin) is not met', () => {
      const result = evaluateAutoApproveEligibility({
        ...baseInput,
        origin: 'other',
      });
      expect(result.eligible).toBe(false);
      expect(result.skippedReasons).toContain('non_isolated_draft_origin');
    });

    it('fails when condition 2 (RBAC permission) is missing', () => {
      const result = evaluateAutoApproveEligibility({
        ...baseInput,
        hasAutoApprovePermission: false,
      });
      expect(result.eligible).toBe(false);
      expect(result.skippedReasons).toContain('missing_permission');
    });

    it('fails when condition 3 (session switch) is off', () => {
      const result = evaluateAutoApproveEligibility({
        ...baseInput,
        sessionAutoApproveDelegation: false,
      });
      expect(result.eligible).toBe(false);
      expect(result.skippedReasons).toContain('session_toggle_off');
    });

    it('fails when condition 4 budget hits strict < boundary (equal value is rejected)', () => {
      const atBoundary = evaluateAutoApproveEligibility({
        ...baseInput,
        plan: {
          ...basePlan,
          budget: { ...basePlan.budget, maxToolCalls: 10 },
        },
      });
      expect(atBoundary.eligible).toBe(false);
      expect(atBoundary.skippedReasons).toContain('budget_not_below_threshold');
    });

    it('fails when condition 4 sees tool outside template, untagged direct write, forbidden category, or TTL over cap', () => {
      expect(
        evaluateAutoApproveEligibility({
          ...baseInput,
          plan: {
            ...basePlan,
            allowedTools: ['catalog:get-entity', 'catalog:list-entities'],
            directWriteTools: [],
          },
        }).skippedReasons,
      ).toContain('tool_outside_auto_approve_template');

      expect(
        evaluateAutoApproveEligibility({
          ...baseInput,
          availableTools: AVAILABLE_TOOLS.map(t =>
            t.id === 'jira:add-comment'
              ? { id: t.id, readOnly: t.readOnly }
              : t,
          ),
          toolCategories: {},
        }).skippedReasons,
      ).toContain('forbidden_or_untagged_tool_category');

      expect(
        evaluateAutoApproveEligibility({
          ...baseInput,
          toolCategories: { 'jira:add-comment': 'deploy' },
        }).skippedReasons,
      ).toContain('forbidden_or_untagged_tool_category');

      expect(
        evaluateAutoApproveEligibility({
          ...baseInput,
          plan: { ...basePlan, ttlSeconds: 3601 },
        }).skippedReasons,
      ).toContain('ttl_exceeds_auto_approve_limit');
    });

    it('fails when condition 5 (recent circuit-breaker cooldown) is active', () => {
      const result = evaluateAutoApproveEligibility({
        ...baseInput,
        hasRecentCircuitBreakerTrip: true,
      });
      expect(result.eligible).toBe(false);
      expect(result.skippedReasons).toContain(
        'circuit_breaker_cooldown_active',
      );
    });
  });

  it('checks dynamic step linkage against open DoD entries', () => {
    const plan: ExecutionPlan = {
      goal: 'Investigate',
      steps: [
        { id: 'step-1', title: 'Check logs', dod: 'Logs inspected' },
        { id: 'step-2', title: 'Summarize', dod: 'Summary ready' },
      ],
      allowedTools: ['catalog:get-entity'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 1000,
        maxToolCalls: 5,
        maxSteps: 2,
        maxWallClockSeconds: 600,
      },
      ttlSeconds: 600,
    };

    expect(
      isDynamicStepLinkedToOpenDod({
        parentDodId: 'step-1',
        plan,
        completedStepIds: new Set(),
      }),
    ).toBe(true);
    expect(
      isDynamicStepLinkedToOpenDod({
        parentDodId: 'step-1',
        plan,
        completedStepIds: new Set(['step-1']),
      }),
    ).toBe(false);
    expect(
      isDynamicStepLinkedToOpenDod({
        parentDodId: 'unknown',
        plan,
        completedStepIds: new Set(),
      }),
    ).toBe(false);
    expect(
      isDynamicStepLinkedToOpenDod({
        parentDodId: undefined,
        plan,
        completedStepIds: new Set(),
      }),
    ).toBe(false);
  });

  it('strictly validates and narrows child plans and rejects widening beyond parent', () => {
    const parent: ExecutionPlan = {
      goal: 'Parent goal',
      steps: [{ id: 'step-1', title: 'Main', dod: 'Done' }],
      allowedTools: ['catalog:get-entity', 'jira:add-comment'],
      directWriteTools: ['jira:add-comment'],
      budget: {
        maxTotalTokens: 20_000,
        maxToolCalls: 10,
        maxSteps: 4,
        maxWallClockSeconds: 1800,
      },
      ttlSeconds: 1800,
    };

    expect(() =>
      narrowPlanForChild({
        parentPlan: parent,
        remainingBudget: parent.budget,
        requested: {
          goal: 'Child widening',
          stepIds: ['step-1'],
          allowedTools: ['catalog:get-entity', 'github:merge-pr'],
          directWriteTools: [],
          budget: {
            maxTotalTokens: 5000,
            maxToolCalls: 4,
            maxSteps: 2,
            maxWallClockSeconds: 600,
          },
          ttlSeconds: 600,
        },
      }),
    ).toThrow(/not allowed by parent plan/);

    const narrowed = narrowPlanForChild({
      parentPlan: parent,
      remainingBudget: {
        maxTotalTokens: 12_000,
        maxToolCalls: 6,
        maxSteps: 3,
        maxWallClockSeconds: 1200,
      },
      requested: {
        goal: 'Child read-only slice',
        stepIds: ['step-1'],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 4,
          maxSteps: 2,
          maxWallClockSeconds: 900,
        },
        ttlSeconds: 900,
      },
    });

    expect(narrowed.allowedTools).toEqual(['catalog:get-entity']);
    expect(narrowed.directWriteTools).toEqual([]);
    expect(narrowed.budget).toEqual({
      maxTotalTokens: 10_000,
      maxToolCalls: 4,
      maxSteps: 2,
      maxWallClockSeconds: 900,
    });
    expect(narrowed.ttlSeconds).toBe(900);
  });
});
