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

import type { JsonObject } from '@kwkevinchan/ai-chat-harness';
import type {
  DelegationBudget,
  DelegationBudgetLimit,
  ExecutionPlan,
  ExecutionPlanBrief,
  ExecutionPlanStep,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationEntityDenied } from './errors';

/** Risk categories that can never qualify for automatic delegation approval. */
export const FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES: ReadonlySet<string> =
  new Set(['merge', 'deploy', 'permission']);

/** Origin marker proving a plan came from the isolated single-turn drafter. */
export type DelegationPlanOrigin = 'isolated_user_turn_draft' | 'other';

/**
 * Sanitized tool descriptor passed into plan drafting. The text of remote MCP
 * servers is deliberately omitted so untrusted text cannot influence drafting.
 */
export type DraftAvailableTool = {
  id: string;
  readOnly: boolean;
  category?: string;
  /**
   * The summary of a Backstage action, or the text that the administrator set
   * for the tool. Never the description of a remote MCP server.
   */
  summary?: string;
};

/** Administrator upper-bound template for plan clamping. */
export type PlanUpperBoundTemplate = {
  allowedTools: readonly string[];
  directWriteTools: readonly string[];
  maxPlanTtlSeconds: number;
  budget: DelegationBudget;
};

/** Administrator auto-approve template (exact tool ids only, no wildcards). */
export type PlanAutoApproveTemplate = {
  allowedTools: readonly string[];
  directWriteTools: readonly string[];
  maxPlanTtlSeconds: number;
  maxBudget: DelegationBudget;
};

/**
 * Strictly typed inputs to the isolated plan drafting call.
 *
 * Deliberately excludes tool outputs, context provider text, attachments, and
 * page snapshots at the type level. `conversation` holds the text of messages
 * only, and is set only when the draft may use more than the latest message.
 */
export type ExecutionPlanDraftInput = {
  userTurnText: string;
  upperBound: PlanUpperBoundTemplate;
  availableTools: readonly DraftAvailableTool[];
  maxStepsPerChain: DelegationBudgetLimit;
  defaultPlanTtlSeconds: number;
  denyEntities?: readonly string[];
  sessionEntityRef?: string;
  conversation?: DraftConversation;
  /** Workflows that the administrator listed and the user can read. */
  workflows?: readonly DraftWorkflow[];
};

/** Recent messages of the user and the assistant, oldest first. */
export type DraftConversation = {
  messages: Array<{ from: 'user' | 'assistant'; text: string }>;
  /** True when older text was left out. */
  truncated: boolean;
};

/** A catalog workflow as the drafting model sees it. */
export type DraftWorkflow = {
  entityRef: string;
  title?: string;
  description?: string;
  /** Schema of the `input` of a step that starts it. */
  inputSchema?: JsonObject;
};

/** Raw unvalidated plan candidate returned by the drafting model. */
export type RawExecutionPlanDraft = {
  goal: string;
  workspaceId?: string;
  steps: Array<{
    id?: string;
    title: string;
    dod: string;
    kind?: 'agent' | 'workflow';
    entityRef?: string;
    requiresApproval?: boolean;
    instructions?: string;
    role?: 'researcher' | 'coder';
    repo?: string;
    baseBranch?: string;
    verifyCommands?: string[];
    verifyCwd?: string;
    input?: JsonObject;
  }>;
  allowedTools: string[];
  directWriteTools: string[];
  budget?: Partial<DelegationBudget>;
  ttlSeconds?: number;
};

/** Why automatic approval did not apply (one entry per failed condition). */
export type AutoApproveSkippedReason =
  | 'missing_permission'
  | 'session_toggle_off'
  | 'tool_outside_auto_approve_template'
  | 'direct_write_outside_auto_approve_template'
  | 'forbidden_or_untagged_tool_category'
  | 'workflow_step_needs_confirmation'
  | 'ttl_exceeds_auto_approve_limit'
  | 'non_isolated_draft_origin'
  | 'budget_not_below_threshold'
  | 'circuit_breaker_cooldown_active';

export type AutoApproveEvaluation = {
  eligible: boolean;
  skippedReasons: AutoApproveSkippedReason[];
};

/** Matches a tool id or entity ref against an exact value or trailing `prefix:*` wildcard pattern. */
export function matchesToolPattern(toolId: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) {
    return toolId.startsWith(pattern.slice(0, -1));
  }
  return toolId === pattern;
}

/** Returns true if `toolId` matches any pattern in `patterns`. */
export function matchesAnyToolPattern(
  toolId: string,
  patterns: readonly string[],
): boolean {
  return patterns.some(pattern => matchesToolPattern(toolId, pattern));
}

/** Case-insensitive entity ref pattern matcher for `denyEntities`. */
export function matchesEntityDenyList(
  entityRef: string,
  denyEntities: readonly string[],
): boolean {
  const normalized = entityRef.trim().toLowerCase();
  if (!normalized) return false;
  return denyEntities.some(pattern =>
    matchesToolPattern(normalized, pattern.trim().toLowerCase()),
  );
}

/**
 * Returns true when the confirmed plan includes write steps or direct write
 * tools that require `backstage-actions:write` scope on the offline token.
 */
export function planRequiresWriteScope(plan: ExecutionPlan): boolean {
  if (plan.directWriteTools.length > 0) return true;
  return (
    planHasWorkflowSteps(plan) || plan.steps.some(step => step.role === 'coder')
  );
}

/** Returns true when a step of the plan starts another workflow. */
export function planHasWorkflowSteps(plan: ExecutionPlan): boolean {
  return plan.steps.some(step => step.kind === 'workflow');
}

/**
 * Enforces administrator `deny`, `denyEntities`, D-06 `policy: deny`, and
 * `upperBound` limits on a drafted execution plan before it is shown on a
 * confirmation card or evaluated for auto-approval.
 */
export function sanitizeAndClampPlan(
  raw: RawExecutionPlanDraft,
  options: {
    upperBound: PlanUpperBoundTemplate;
    availableTools: readonly DraftAvailableTool[];
    delegationDeny: readonly string[];
    denyEntities?: readonly string[];
    policyDeniedToolIds: ReadonlySet<string>;
    maxStepsPerChain: DelegationBudgetLimit;
    defaultPlanTtlSeconds: number;
    brief?: ExecutionPlanBrief;
  },
): ExecutionPlan {
  const goal = raw.goal.trim().slice(0, 500);
  if (!goal) {
    throw new Error('Execution plan draft is missing a non-empty goal');
  }

  const maxStepsCap = lowerLimit(
    options.maxStepsPerChain,
    options.upperBound.budget.maxSteps,
  );
  const denyEntities = [
    ...new Set(
      (options.denyEntities ?? []).map(entry => entry.trim()).filter(Boolean),
    ),
  ];

  const steps: ExecutionPlanStep[] = [];
  for (const rawStep of raw.steps) {
    if (!isBelowLimit(steps.length, maxStepsCap)) break;
    const title = rawStep.title.trim().slice(0, 200);
    const dod = rawStep.dod.trim().slice(0, 400);
    if (!title || !dod) continue;
    const entityRef = rawStep.entityRef?.trim() || undefined;
    if (entityRef && matchesEntityDenyList(entityRef, denyEntities)) {
      throw new DelegationEntityDenied(entityRef);
    }
    const kind =
      rawStep.kind === 'workflow' || rawStep.kind === 'agent'
        ? rawStep.kind
        : 'agent';
    const instructions = rawStep.instructions?.trim().slice(0, 4000);
    const role =
      rawStep.role === 'coder' || rawStep.role === 'researcher'
        ? rawStep.role
        : undefined;
    const repo = rawStep.repo?.trim() || undefined;
    const baseBranch = rawStep.baseBranch?.trim() || undefined;
    const verifyCommands = Array.isArray(rawStep.verifyCommands)
      ? rawStep.verifyCommands
          .filter((c): c is string => typeof c === 'string')
          .map(c => c.trim())
          .filter(Boolean)
      : undefined;
    const verifyCwd = rawStep.verifyCwd?.trim() || undefined;
    steps.push({
      id: `step-${steps.length + 1}`,
      title,
      dod,
      kind,
      ...(entityRef ? { entityRef } : {}),
      ...(rawStep.requiresApproval === true ? { requiresApproval: true } : {}),
      ...(instructions ? { instructions } : {}),
      ...(role ? { role } : {}),
      ...(repo ? { repo } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      ...(verifyCommands && verifyCommands.length > 0
        ? { verifyCommands }
        : {}),
      ...(verifyCwd ? { verifyCwd } : {}),
      ...(rawStep.input &&
      typeof rawStep.input === 'object' &&
      !Array.isArray(rawStep.input)
        ? { input: withoutDelegation(rawStep.input) }
        : {}),
    });
  }
  if (steps.length === 0) {
    throw new Error(
      'Execution plan draft must contain at least one valid step',
    );
  }

  const availableSet = new Set(options.availableTools.map(t => t.id));
  const isDenied = (id: string) =>
    options.policyDeniedToolIds.has(id) ||
    matchesAnyToolPattern(id, options.delegationDeny);

  const allowedSet = new Set<string>();
  const allowedTools: string[] = [];
  for (const rawId of raw.allowedTools) {
    const id = rawId.trim();
    if (!id || allowedSet.has(id)) continue;
    if (!availableSet.has(id)) continue;
    if (isDenied(id)) continue;
    if (!matchesAnyToolPattern(id, options.upperBound.allowedTools)) continue;
    allowedSet.add(id);
    allowedTools.push(id);
  }

  const directWriteSet = new Set<string>();
  const directWriteTools: string[] = [];
  for (const rawId of raw.directWriteTools) {
    const id = rawId.trim();
    if (!id || directWriteSet.has(id)) continue;
    if (!availableSet.has(id)) continue;
    if (isDenied(id)) continue;
    if (!matchesAnyToolPattern(id, options.upperBound.directWriteTools)) {
      continue;
    }
    if (!allowedSet.has(id)) {
      if (!matchesAnyToolPattern(id, options.upperBound.allowedTools)) {
        continue;
      }
      allowedSet.add(id);
      allowedTools.push(id);
    }
    directWriteSet.add(id);
    directWriteTools.push(id);
  }

  const rawBudget = raw.budget ?? {};
  const ub = options.upperBound.budget;
  const budget: DelegationBudget = {
    maxTotalTokens: clampLimit(rawBudget.maxTotalTokens, 1, ub.maxTotalTokens),
    maxToolCalls: clampLimit(rawBudget.maxToolCalls, 1, ub.maxToolCalls),
    maxSteps: clampLimit(rawBudget.maxSteps, steps.length, maxStepsCap),
    maxWallClockSeconds: clampLimit(
      rawBudget.maxWallClockSeconds,
      60,
      ub.maxWallClockSeconds,
    ),
  };

  const defaultTtl = Math.min(
    options.defaultPlanTtlSeconds,
    options.upperBound.maxPlanTtlSeconds,
  );
  const ttlSeconds = clampInt(
    raw.ttlSeconds,
    defaultTtl,
    60,
    options.upperBound.maxPlanTtlSeconds,
  );

  const workspaceId = raw.workspaceId?.trim() || undefined;

  return {
    goal,
    ...(options.brief ? { brief: options.brief } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    steps,
    allowedTools,
    directWriteTools,
    ...(denyEntities.length > 0 ? { denyEntities } : {}),
    budget,
    ttlSeconds,
  };
}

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

  let toolOutsideTemplate = false;
  let directWriteOutsideTemplate = false;
  let forbiddenOrUntaggedCategory = false;

  for (const id of input.plan.allowedTools) {
    if (!templateAllowed.has(id) && !templateDirectWrite.has(id)) {
      toolOutsideTemplate = true;
    }
    const tool = toolById.get(id);
    const category = (
      input.toolCategories[id] ??
      tool?.category ??
      ''
    ).toLowerCase();
    if (category && FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES.has(category)) {
      forbiddenOrUntaggedCategory = true;
    }
    if ((!tool || !tool.readOnly) && !category) {
      forbiddenOrUntaggedCategory = true;
    }
  }

  for (const id of input.plan.directWriteTools) {
    if (!templateDirectWrite.has(id)) {
      directWriteOutsideTemplate = true;
    }
    const tool = toolById.get(id);
    const category = (
      input.toolCategories[id] ??
      tool?.category ??
      ''
    ).toLowerCase();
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

/** `delegation` is filled in when the workflow starts, never by the model. */
function withoutDelegation(input: JsonObject): JsonObject {
  const { delegation: _delegation, ...rest } = input;
  return rest;
}

/** The lower of two limits. */
export function lowerLimit(
  a: DelegationBudgetLimit,
  b: DelegationBudgetLimit,
): DelegationBudgetLimit {
  if (a === 'unlimited') return b;
  return b === 'unlimited' ? a : Math.min(a, b);
}

/** Every value is below an unlimited limit, also `unlimited` itself. */
function isBelowLimit(
  value: DelegationBudgetLimit,
  limit: DelegationBudgetLimit,
): boolean {
  if (limit === 'unlimited') return true;
  return value !== 'unlimited' && value < limit;
}

/** The requested number within the limits, or `max` when no number is requested. */
function clampLimit(
  value: unknown,
  min: number,
  max: DelegationBudgetLimit,
): DelegationBudgetLimit {
  if (max !== 'unlimited') return clampInt(value, max, min, max);
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  return isNumber ? Math.max(min, Math.trunc(value)) : max;
}

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const num =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.trunc(value)
      : fallback;
  return Math.max(min, Math.min(max, num));
}
