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

import type {
  DelegationBudget,
  ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DraftAvailableTool } from './draft';
import { isBelowLimit } from './limits';
import { planHasWorkflowSteps } from './plan';

/** Risk categories that can never qualify for automatic delegation approval. */
export const FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES: ReadonlySet<string> =
  new Set(['merge', 'deploy', 'permission']);

/** Origin marker proving a plan came from the isolated single-turn drafter. */
export type DelegationPlanOrigin = 'isolated_user_turn_draft' | 'other';

/** Administrator auto-approve template (exact tool ids only, no wildcards). */
export type PlanAutoApproveTemplate = {
  allowedTools: readonly string[];
  directWriteTools: readonly string[];
  maxPlanTtlSeconds: number;
  maxBudget: DelegationBudget;
};

/** Why automatic approval did not apply (one entry per failed condition). */
export type AutoApproveSkippedReason =
  | 'missing_permission'
  | 'session_toggle_off'
  | 'tool_outside_auto_approve_template'
  | 'direct_write_outside_auto_approve_template'
  | 'forbidden_or_untagged_tool_category'
  | 'workflow_step_needs_confirmation'
  | 'publish_pr_step_needs_confirmation'
  | 'ttl_exceeds_auto_approve_limit'
  | 'non_isolated_draft_origin'
  | 'budget_not_below_threshold'
  | 'circuit_breaker_cooldown_active';

export type AutoApproveEvaluation = {
  eligible: boolean;
  skippedReasons: AutoApproveSkippedReason[];
};

/**
 * Evaluates all five auto-approval conditions for a clamped execution plan.
 * Returns `eligible: true` only when every single condition holds.
 */
export function evaluateAutoApproveEligibility(input: {
  plan: ExecutionPlan;
  origin: DelegationPlanOrigin;
  hasAutoApprovePermission: boolean;
  sessionAutoApproveDelegation: boolean;
  autoApproveTemplate: PlanAutoApproveTemplate;
  availableTools: readonly DraftAvailableTool[];
  toolCategories: Readonly<Record<string, string>>;
  hasRecentCircuitBreakerTrip: boolean;
}): AutoApproveEvaluation {
  const skippedReasons: AutoApproveSkippedReason[] = [];

  // Condition 1: permission granted (with permission.enabled === true) AND owner enabled session toggle.
  if (!input.hasAutoApprovePermission) {
    skippedReasons.push('missing_permission');
  }
  if (!input.sessionAutoApproveDelegation) {
    skippedReasons.push('session_toggle_off');
  }

  // Condition 2: plan falls strictly inside exact auto-approve template AND runtime category re-check passes.
  const templateAllowed = new Set(
    input.autoApproveTemplate.allowedTools.filter(t => !t.includes('*')),
  );
  const templateDirectWrite = new Set(
    input.autoApproveTemplate.directWriteTools.filter(t => !t.includes('*')),
  );
  const toolById = new Map(input.availableTools.map(t => [t.id, t]));
  const categoryOf = (id: string) =>
    (
      input.toolCategories[id] ??
      toolById.get(id)?.category ??
      ''
    ).toLowerCase();

  let toolOutsideTemplate = false;
  let directWriteOutsideTemplate = false;
  let forbiddenOrUntaggedCategory = false;

  for (const id of input.plan.allowedTools) {
    if (!templateAllowed.has(id) && !templateDirectWrite.has(id)) {
      toolOutsideTemplate = true;
    }
    const category = categoryOf(id);
    if (FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES.has(category)) {
      forbiddenOrUntaggedCategory = true;
    }
    if (!toolById.get(id)?.readOnly && !category) {
      forbiddenOrUntaggedCategory = true;
    }
  }

  for (const id of input.plan.directWriteTools) {
    if (!templateDirectWrite.has(id)) {
      directWriteOutsideTemplate = true;
    }
    const category = categoryOf(id);
    if (!category || FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES.has(category)) {
      forbiddenOrUntaggedCategory = true;
    }
  }

  if (toolOutsideTemplate) {
    skippedReasons.push('tool_outside_auto_approve_template');
  }
  if (directWriteOutsideTemplate) {
    skippedReasons.push('direct_write_outside_auto_approve_template');
  }
  if (forbiddenOrUntaggedCategory) {
    skippedReasons.push('forbidden_or_untagged_tool_category');
  }
  // The template says which tools a plan may use, not what a workflow does with
  // its input, so the owner has to see that input first.
  if (planHasWorkflowSteps(input.plan)) {
    skippedReasons.push('workflow_step_needs_confirmation');
  }
  // Such a step pushes to a repository, so the owner has to see it first too.
  if (input.plan.steps.some(step => step.publishPr)) {
    skippedReasons.push('publish_pr_step_needs_confirmation');
  }
  if (input.plan.ttlSeconds > input.autoApproveTemplate.maxPlanTtlSeconds) {
    skippedReasons.push('ttl_exceeds_auto_approve_limit');
  }

  // Condition 3: isolated single-turn drafting origin.
  if (input.origin !== 'isolated_user_turn_draft') {
    skippedReasons.push('non_isolated_draft_origin');
  }

  // Condition 4: all four budget limits strictly less than (`<`) maxBudget thresholds.
  const b = input.plan.budget;
  const max = input.autoApproveTemplate.maxBudget;
  if (
    !(
      isBelowLimit(b.maxTotalTokens, max.maxTotalTokens) &&
      isBelowLimit(b.maxToolCalls, max.maxToolCalls) &&
      isBelowLimit(b.maxSteps, max.maxSteps) &&
      isBelowLimit(b.maxWallClockSeconds, max.maxWallClockSeconds)
    )
  ) {
    skippedReasons.push('budget_not_below_threshold');
  }

  // Condition 5: no circuit-breaker trip within the cooldown window.
  if (input.hasRecentCircuitBreakerTrip) {
    skippedReasons.push('circuit_breaker_cooldown_active');
  }

  return {
    eligible: skippedReasons.length === 0,
    skippedReasons,
  };
}
