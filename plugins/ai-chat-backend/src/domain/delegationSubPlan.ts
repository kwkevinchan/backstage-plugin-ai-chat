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
  ExecutionPlanStep,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** Hard upper bound on sub-delegation nesting depth (0 -> 1 -> 2). */
export const HARD_MAX_DELEGATION_DEPTH = 2;

/** Hard upper bound on total steps across a delegation chain (including redispatches). */
export const HARD_MAX_DELEGATION_STEPS = 10;

export type DeriveChildPlanInput = {
  parentPlan: ExecutionPlan;
  parentDepth: number;
  parentExpiresAt: string;
  chain: {
    maxTotalTokens: number;
    maxToolCalls: number;
    maxSteps: number;
    maxWallClockSeconds: number;
    usedTotalTokens: number;
    usedToolCalls: number;
    usedSteps: number;
    startedAt?: string;
    trippedAt?: string;
    expiresAt: string;
  };
  maxDepth: number;
  maxStepsPerChain: number;
  nowIso: string;
  /**
   * Re-runs a step at the same nesting level as the parent. The depth does not
   * increase, so the maximum nesting depth is not applied; only the chain step
   * limit bounds redispatching.
   */
  redispatch?: boolean;
  /** Subset of parent step IDs to assign to the child delegation. */
  stepIds?: readonly string[];
  /** Optional narrowed tool allowlist (must be a subset of parent's allowedTools). */
  requestedAllowedTools?: readonly string[];
  /** Optional narrowed direct-write allowlist (must be a subset of parent's directWriteTools). */
  requestedDirectWriteTools?: readonly string[];
  /** Optional requested budget (must not exceed remaining chain budget). */
  requestedBudget?: Partial<DelegationBudget>;
  /** Optional requested expiry (must not exceed parent's expiresAt). */
  requestedExpiresAt?: string;
  /** Optional narrowed goal label for the child sub-plan. */
  goal?: string;
};

export type DeriveChildPlanResult =
  | { ok: true; plan: ExecutionPlan; expiresAt: string }
  | { ok: false; reason: string };

/**
 * Deterministically derives a child execution plan as a strict subset of its
 * parent plan without re-drafting through a model.
 *
 * Enforces:
 * - maximum sub-delegation depth (`<= min(maxDepth, 2)`), except for
 *   same-level redispatch, which keeps the parent's depth
 * - chain-wide total step limit (`usedSteps < min(chain.maxSteps, maxStepsPerChain, 10)`)
 * - tool allowlists (`child.allowedTools ⊆ parent.allowedTools`,
 *   `child.directWriteTools ⊆ parent.directWriteTools`)
 * - expiry (`child.expiresAt <= min(parentExpiresAt, chain.expiresAt)`)
 * - step inheritance (each `stepId` must exist in `parentPlan.steps` and keeps
 *   its immutable `id` and `dod`)
 * - remaining chain budget bounds
 */
export function deriveChildExecutionPlan(
  input: DeriveChildPlanInput,
): DeriveChildPlanResult {
  const effectiveMaxDepth = Math.min(input.maxDepth, HARD_MAX_DELEGATION_DEPTH);
  const nextDepth = input.redispatch
    ? input.parentDepth
    : input.parentDepth + 1;
  if (!input.redispatch && nextDepth > effectiveMaxDepth) {
    return {
      ok: false,
      reason: `Sub-delegation depth ${nextDepth} exceeds maximum allowed depth ${effectiveMaxDepth}`,
    };
  }

  if (input.chain.trippedAt) {
    return {
      ok: false,
      reason: 'Delegation chain circuit breaker has already tripped',
    };
  }

  const effectiveMaxSteps = Math.min(
    input.chain.maxSteps,
    input.maxStepsPerChain,
    HARD_MAX_DELEGATION_STEPS,
  );
  if (input.chain.usedSteps >= effectiveMaxSteps) {
    return {
      ok: false,
      reason: `Delegation chain step limit reached (${input.chain.usedSteps}/${effectiveMaxSteps})`,
    };
  }

  const nowMs = Date.parse(input.nowIso);
  const parentExpiryMs = Date.parse(input.parentExpiresAt);
  const chainExpiryMs = Date.parse(input.chain.expiresAt);
  const maxExpiryMs = Math.min(parentExpiryMs, chainExpiryMs);
  if (
    Number.isNaN(nowMs) ||
    Number.isNaN(maxExpiryMs) ||
    maxExpiryMs <= nowMs
  ) {
    return {
      ok: false,
      reason: 'Parent delegation or chain has already expired',
    };
  }

  let resolvedExpiryMs = maxExpiryMs;
  if (input.requestedExpiresAt !== undefined) {
    const requestedMs = Date.parse(input.requestedExpiresAt);
    if (Number.isNaN(requestedMs) || requestedMs <= nowMs) {
      return {
        ok: false,
        reason: 'Requested child expiresAt must be in the future',
      };
    }
    if (requestedMs > maxExpiryMs) {
      return {
        ok: false,
        reason: 'Child expiresAt cannot exceed parent delegation expiresAt',
      };
    }
    resolvedExpiryMs = requestedMs;
  }

  const parentAllowed = new Set(input.parentPlan.allowedTools);
  const parentDirectWrites = new Set(input.parentPlan.directWriteTools);

  const allowedTools = input.requestedAllowedTools
    ? [...new Set(input.requestedAllowedTools)]
    : [...input.parentPlan.allowedTools];
  for (const toolId of allowedTools) {
    if (!parentAllowed.has(toolId)) {
      return {
        ok: false,
        reason: `Child tool "${toolId}" is outside parent execution plan allowedTools`,
      };
    }
  }

  const directWriteTools = input.requestedDirectWriteTools
    ? [...new Set(input.requestedDirectWriteTools)]
    : [...input.parentPlan.directWriteTools];
  for (const toolId of directWriteTools) {
    if (!parentDirectWrites.has(toolId)) {
      return {
        ok: false,
        reason: `Child direct write tool "${toolId}" is outside parent execution plan directWriteTools`,
      };
    }
    if (!allowedTools.includes(toolId)) {
      return {
        ok: false,
        reason: `Child direct write tool "${toolId}" must also be included in child allowedTools`,
      };
    }
  }

  let steps: ExecutionPlanStep[];
  if (input.stepIds && input.stepIds.length > 0) {
    const byId = new Map(input.parentPlan.steps.map(step => [step.id, step]));
    const selected: ExecutionPlanStep[] = [];
    for (const stepId of new Set(input.stepIds)) {
      const parentStep = byId.get(stepId);
      if (!parentStep) {
        return {
          ok: false,
          reason: `Step "${stepId}" does not exist in parent execution plan`,
        };
      }
      selected.push({
        id: parentStep.id,
        title: parentStep.title,
        dod: parentStep.dod,
      });
    }
    steps = selected;
  } else {
    steps = input.parentPlan.steps.map(step => ({
      id: step.id,
      title: step.title,
      dod: step.dod,
    }));
  }

  const remainingTokens = Math.max(
    0,
    input.chain.maxTotalTokens - input.chain.usedTotalTokens,
  );
  const remainingToolCalls = Math.max(
    0,
    input.chain.maxToolCalls - input.chain.usedToolCalls,
  );
  const remainingSteps = Math.max(0, effectiveMaxSteps - input.chain.usedSteps);
  const elapsedSeconds = input.chain.startedAt
    ? Math.max(
        0,
        Math.floor((nowMs - Date.parse(input.chain.startedAt)) / 1000),
      )
    : 0;
  const remainingWallClockSeconds = Math.max(
    0,
    input.chain.maxWallClockSeconds - elapsedSeconds,
  );

  if (
    remainingTokens <= 0 ||
    remainingToolCalls <= 0 ||
    remainingSteps <= 0 ||
    remainingWallClockSeconds <= 0
  ) {
    return {
      ok: false,
      reason: 'Delegation chain has no remaining budget for a child delegation',
    };
  }

  const reqBudget = input.requestedBudget;
  if (reqBudget) {
    if (
      reqBudget.maxTotalTokens !== undefined &&
      reqBudget.maxTotalTokens > remainingTokens
    ) {
      return {
        ok: false,
        reason: 'Child token budget exceeds remaining chain budget',
      };
    }
    if (
      reqBudget.maxToolCalls !== undefined &&
      reqBudget.maxToolCalls > remainingToolCalls
    ) {
      return {
        ok: false,
        reason: 'Child tool call budget exceeds remaining chain budget',
      };
    }
    if (
      reqBudget.maxSteps !== undefined &&
      reqBudget.maxSteps > remainingSteps
    ) {
      return {
        ok: false,
        reason: 'Child step budget exceeds remaining chain budget',
      };
    }
    if (
      reqBudget.maxWallClockSeconds !== undefined &&
      reqBudget.maxWallClockSeconds > remainingWallClockSeconds
    ) {
      return {
        ok: false,
        reason: 'Child wall-clock budget exceeds remaining chain budget',
      };
    }
  }

  const budget: DelegationBudget = {
    maxTotalTokens: Math.min(
      reqBudget?.maxTotalTokens ?? remainingTokens,
      remainingTokens,
    ),
    maxToolCalls: Math.min(
      reqBudget?.maxToolCalls ?? remainingToolCalls,
      remainingToolCalls,
    ),
    maxSteps: Math.min(reqBudget?.maxSteps ?? remainingSteps, remainingSteps),
    maxWallClockSeconds: Math.min(
      reqBudget?.maxWallClockSeconds ?? remainingWallClockSeconds,
      remainingWallClockSeconds,
    ),
  };

  const expiresAt = new Date(resolvedExpiryMs).toISOString();
  const ttlSeconds = Math.max(1, Math.floor((resolvedExpiryMs - nowMs) / 1000));
  const goal = (input.goal?.trim() || input.parentPlan.goal).slice(0, 500);

  return {
    ok: true,
    expiresAt,
    plan: {
      goal,
      steps,
      allowedTools,
      directWriteTools,
      budget,
      ttlSeconds,
      expiresAt,
    },
  };
}
