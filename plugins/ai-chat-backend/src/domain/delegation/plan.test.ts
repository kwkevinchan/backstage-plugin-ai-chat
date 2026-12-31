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
  matchesEntityDenyList,
  matchesToolPattern,
  planRequiresWriteScope,
  sanitizeAndClampPlan,
  type DraftAvailableTool,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
  type RawExecutionPlanDraft,
} from '.';
import {
  DelegationDraftFormatInvalid,
  DelegationEntityDenied,
} from '../errors';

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

  it('keeps unlimited limits, more than 10 steps, and smaller requested numbers', () => {
    const plan = sanitizeAndClampPlan(
      {
        goal: 'Long work',
        steps: Array.from({ length: 12 }, (_, idx) => ({
          id: `s${idx + 1}`,
          title: `Step ${idx + 1}`,
          dod: `DoD ${idx + 1}`,
        })),
        allowedTools: [],
        directWriteTools: [],
        budget: { maxToolCalls: 5000 },
      },
      {
        upperBound: {
          ...UPPER_BOUND,
          budget: {
            maxTotalTokens: 'unlimited',
            maxToolCalls: 'unlimited',
            maxSteps: 'unlimited',
            maxWallClockSeconds: 3600,
          },
        },
        availableTools: AVAILABLE_TOOLS,
        delegationDeny: [],
        policyDeniedToolIds: new Set(),
        maxStepsPerChain: 'unlimited',
        defaultPlanTtlSeconds: 3600,
      },
    );
    expect(plan.steps).toHaveLength(12);
    expect(plan.budget).toEqual({
      maxTotalTokens: 'unlimited',
      maxToolCalls: 5000,
      maxSteps: 'unlimited',
      maxWallClockSeconds: 3600,
    });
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

  it('keeps publishPr only on a coder agent step with a repository and a base branch', () => {
    const sanitize = (step: object) =>
      sanitizeAndClampPlan(
        {
          goal: 'Fix',
          steps: [{ title: 'Fix it', dod: 'Fixed', ...step }],
          allowedTools: [],
          directWriteTools: [],
        },
        {
          upperBound: UPPER_BOUND,
          availableTools: AVAILABLE_TOOLS,
          delegationDeny: [],
          policyDeniedToolIds: new Set(),
          maxStepsPerChain: 5,
          defaultPlanTtlSeconds: 3600,
        },
      ).steps[0];
    const target = { repo: 'acme/app', baseBranch: 'main' };

    const published = sanitize({
      publishPr: true,
      prTitle: ' Title ',
      ...target,
    });
    expect(published).toMatchObject({
      role: 'coder',
      publishPr: true,
      prTitle: 'Title',
    });
    expect(() =>
      sanitize({ publishPr: true, role: 'researcher', ...target }),
    ).toThrow(DelegationDraftFormatInvalid);
    expect(() => sanitize({ publishPr: true, repo: 'acme/app' })).toThrow(
      DelegationDraftFormatInvalid,
    );
    expect(
      sanitize({ kind: 'workflow', publishPr: true, ...target }),
    ).not.toHaveProperty('publishPr');
    expect(sanitize({ prTitle: 'Title', ...target })).not.toHaveProperty(
      'prTitle',
    );
  });

  describe('agent steps of one sandbox', () => {
    const app = { repo: 'acme/app', baseBranch: 'main' };
    const research = { title: 'Look', dod: 'Looked', role: 'researcher' };
    const publish = {
      title: 'Fix',
      dod: 'Fixed',
      role: 'coder',
      publishPr: true,
      ...app,
    };
    const sanitize = (...steps: object[]) =>
      sanitizeAndClampPlan(
        {
          goal: 'Fix',
          steps: steps as RawExecutionPlanDraft['steps'],
          allowedTools: [],
          directWriteTools: [],
        },
        {
          upperBound: UPPER_BOUND,
          availableTools: AVAILABLE_TOOLS,
          delegationDeny: [],
          policyDeniedToolIds: new Set(),
          maxStepsPerChain: 5,
          defaultPlanTtlSeconds: 3600,
        },
      );

    it.each([
      ['two repositories', [{ ...research, repo: 'acme/other' }, publish]],
      ['a step without repo before publishPr', [research, publish]],
      ['two publishPr steps', [publish, publish]],
      [
        'two base branches',
        [{ ...research, ...app, baseBranch: 'release-1' }, publish],
      ],
      [
        'a repository without a base branch',
        [{ ...research, repo: 'acme/app' }, publish],
      ],
    ])('refuses %s', (_name, steps) => {
      expect(() => sanitize(...steps)).toThrow(DelegationDraftFormatInvalid);
    });

    it('accepts a later step without a base branch', () => {
      expect(() =>
        sanitize({ ...research, ...app }, { ...research, repo: 'acme/app' }),
      ).not.toThrow();
    });

    it('accepts a plan without a repository or without agent steps', () => {
      const workflow = { title: 'Run', dod: 'Ran', kind: 'workflow' };
      expect(() => sanitize(research)).not.toThrow();
      expect(() => sanitize({ ...research, repo: '  ' })).not.toThrow();
      expect(() => sanitize(workflow, workflow)).not.toThrow();
    });

    it('accepts research and publishPr on one repository', () => {
      expect(
        sanitize({ ...research, ...app }, publish).steps.map(s => s.repo),
      ).toEqual(['acme/app', 'acme/app']);
    });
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

    it('approves an unlimited budget only when that threshold is unlimited too', () => {
      const input = {
        ...baseInput,
        plan: {
          ...basePlan,
          budget: { ...basePlan.budget, maxTotalTokens: 'unlimited' as const },
        },
      };
      expect(evaluateAutoApproveEligibility(input).skippedReasons).toContain(
        'budget_not_below_threshold',
      );
      expect(
        evaluateAutoApproveEligibility({
          ...input,
          autoApproveTemplate: {
            ...AUTO_APPROVE,
            maxBudget: {
              ...AUTO_APPROVE.maxBudget,
              maxTotalTokens: 'unlimited',
            },
          },
        }).skippedReasons,
      ).not.toContain('budget_not_below_threshold');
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

    it('fails when a step starts a workflow, for a plan that is approved with agent steps only', () => {
      const [step] = basePlan.steps;
      const withKind = (kind: 'agent' | 'workflow') =>
        evaluateAutoApproveEligibility({
          ...baseInput,
          plan: { ...basePlan, steps: [step, { ...step, id: 'step-2', kind }] },
        });
      expect(withKind('agent')).toEqual({ eligible: true, skippedReasons: [] });
      expect(withKind('workflow')).toEqual({
        eligible: false,
        skippedReasons: ['workflow_step_needs_confirmation'],
      });
    });

    it('fails when an agent step publishes a pull or merge request', () => {
      const [step] = basePlan.steps;
      const result = evaluateAutoApproveEligibility({
        ...baseInput,
        plan: { ...basePlan, steps: [{ ...step, publishPr: true }] },
      });
      expect(result).toEqual({
        eligible: false,
        skippedReasons: ['publish_pr_step_needs_confirmation'],
      });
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

  it('rejects steps whose entityRef matches denyEntities case-insensitively and preserves brief/workspaceId/entityRef/requiresApproval', () => {
    expect(
      matchesEntityDenyList('Component:Default/Prod-Payments', [
        'component:default/prod-*',
      ]),
    ).toBe(true);
    expect(
      matchesEntityDenyList('component:default/dev-api', [
        'component:default/prod-*',
      ]),
    ).toBe(false);

    expect(() =>
      sanitizeAndClampPlan(
        {
          goal: 'Touch prod',
          steps: [
            {
              title: 'Edit prod',
              dod: 'Done',
              entityRef: 'component:default/prod-billing',
            },
          ],
          allowedTools: ['catalog:get-entity'],
          directWriteTools: [],
        },
        {
          upperBound: UPPER_BOUND,
          availableTools: AVAILABLE_TOOLS,
          delegationDeny: [],
          denyEntities: ['component:default/prod-*'],
          policyDeniedToolIds: new Set(),
          maxStepsPerChain: 5,
          defaultPlanTtlSeconds: 3600,
        },
      ),
    ).toThrow(DelegationEntityDenied);

    const plan = sanitizeAndClampPlan(
      {
        goal: 'Inspect service',
        workspaceId: `ws-${'a'.repeat(32)}`,
        steps: [
          {
            title: 'Inspect',
            dod: 'Summary written',
            kind: 'agent',
            role: 'researcher',
            entityRef: 'component:default/dev-api',
            requiresApproval: true,
          },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      },
      {
        upperBound: UPPER_BOUND,
        availableTools: AVAILABLE_TOOLS,
        delegationDeny: [],
        denyEntities: ['component:default/prod-*'],
        policyDeniedToolIds: new Set(),
        maxStepsPerChain: 5,
        defaultPlanTtlSeconds: 3600,
        brief: {
          instructions: 'Inspect dev-api',
          skills: ['triage'],
        },
        allowedWorkspaceIds: new Set([`ws-${'a'.repeat(32)}`]),
      },
    );
    expect(plan.workspaceId).toBe(`ws-${'a'.repeat(32)}`);
    expect(plan.brief).toEqual({
      instructions: 'Inspect dev-api',
      skills: ['triage'],
    });
    expect(plan.denyEntities).toEqual(['component:default/prod-*']);
    expect(plan.steps[0]).toMatchObject({
      kind: 'agent',
      role: 'researcher',
      entityRef: 'component:default/dev-api',
      requiresApproval: true,
    });
  });

  it('determines whether a plan requires write scope', () => {
    const readOnlyPlan: ExecutionPlan = {
      goal: 'Read only',
      steps: [
        {
          id: 'step-1',
          title: 'Research',
          dod: 'Done',
          kind: 'agent',
          role: 'researcher',
        },
      ],
      allowedTools: ['catalog:get-entity'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 1000,
        maxToolCalls: 5,
        maxSteps: 1,
        maxWallClockSeconds: 600,
      },
      ttlSeconds: 600,
    };
    expect(planRequiresWriteScope(readOnlyPlan)).toBe(false);
    expect(
      planRequiresWriteScope({
        ...readOnlyPlan,
        directWriteTools: ['jira:add-comment'],
      }),
    ).toBe(true);
    expect(
      planRequiresWriteScope({
        ...readOnlyPlan,
        steps: [{ ...readOnlyPlan.steps[0], role: 'coder' }],
      }),
    ).toBe(true);
    expect(
      planRequiresWriteScope({
        ...readOnlyPlan,
        steps: [{ ...readOnlyPlan.steps[0], kind: 'workflow' }],
      }),
    ).toBe(true);
  });
});
