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
import {
  DelegationDraftEmptySteps,
  DelegationDraftFormatInvalid,
  DelegationEntityDenied,
} from '../errors';
import type {
  DraftAvailableTool,
  PlanUpperBoundTemplate,
  RawExecutionPlanDraft,
} from './draft';
import { clampInt, clampLimit, isBelowLimit, lowerLimit } from './limits';
import { matchesAnyToolPattern, matchesEntityDenyList } from './matching';
import { WORKSPACE_ID_RE } from './workspace';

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

/** The limits of the administrator that a drafted plan must stay within. */
type PlanLimits = {
  upperBound: PlanUpperBoundTemplate;
  availableTools: readonly DraftAvailableTool[];
  delegationDeny: readonly string[];
  denyEntities?: readonly string[];
  policyDeniedToolIds: ReadonlySet<string>;
  maxStepsPerChain: DelegationBudgetLimit;
  defaultPlanTtlSeconds: number;
  brief?: ExecutionPlanBrief;
  /** The workspaces of the user. A plan keeps no other `workspaceId`. */
  allowedWorkspaceIds?: ReadonlySet<string>;
};

/**
 * Enforces administrator `deny`, `denyEntities`, D-06 `policy: deny`, and
 * `upperBound` limits on a drafted execution plan before it is shown on a
 * confirmation card or evaluated for auto-approval.
 */
export function sanitizeAndClampPlan(
  raw: RawExecutionPlanDraft,
  options: PlanLimits,
): ExecutionPlan {
  const { upperBound } = options;
  const goal = raw.goal.trim().slice(0, 500);
  if (!goal) {
    throw new Error('Execution plan draft is missing a non-empty goal');
  }

  const maxSteps = lowerLimit(
    options.maxStepsPerChain,
    upperBound.budget.maxSteps,
  );
  const denyEntities = [
    ...new Set(
      (options.denyEntities ?? []).map(entry => entry.trim()).filter(Boolean),
    ),
  ];
  const steps = clampSteps(raw.steps, maxSteps, denyEntities);
  assertOneSandbox(steps);
  const { allowedTools, directWriteTools } = clampTools(raw, options);
  const workspaceId = reusedWorkspaceId(raw, options.allowedWorkspaceIds);

  return {
    goal,
    ...(options.brief ? { brief: options.brief } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    steps,
    allowedTools,
    directWriteTools,
    ...(denyEntities.length > 0 ? { denyEntities } : {}),
    budget: clampBudget(raw.budget ?? {}, steps.length, {
      ...upperBound.budget,
      maxSteps,
    }),
    ttlSeconds: clampInt(
      raw.ttlSeconds,
      Math.min(options.defaultPlanTtlSeconds, upperBound.maxPlanTtlSeconds),
      60,
      upperBound.maxPlanTtlSeconds,
    ),
  };
}

/** The `workspaceId` of the draft, when it is one of the user's. */
function reusedWorkspaceId(
  raw: RawExecutionPlanDraft,
  allowed: ReadonlySet<string> | undefined,
): string | undefined {
  const id = raw.workspaceId?.trim();
  return id && WORKSPACE_ID_RE.test(id) && allowed?.has(id) ? id : undefined;
}

/** The steps with a title and a definition of done, up to the limit. */
function clampSteps(
  rawSteps: RawExecutionPlanDraft['steps'],
  maxSteps: DelegationBudgetLimit,
  denyEntities: readonly string[],
): ExecutionPlanStep[] {
  const steps: ExecutionPlanStep[] = [];
  for (const rawStep of rawSteps) {
    if (!isBelowLimit(steps.length, maxSteps)) break;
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
    const publishPr = kind === 'agent' && rawStep.publishPr === true;
    if (publishPr && (role === 'researcher' || !repo || !baseBranch)) {
      throw new DelegationDraftFormatInvalid(
        `Step "${title}" sets "publishPr", which needs role "coder", "repo" and "baseBranch"`,
      );
    }
    const prTitle = publishPr ? rawStep.prTitle?.trim() : undefined;
    steps.push({
      id: `step-${steps.length + 1}`,
      title,
      dod,
      kind,
      ...(entityRef ? { entityRef } : {}),
      ...(rawStep.requiresApproval === true ? { requiresApproval: true } : {}),
      ...(instructions ? { instructions } : {}),
      ...(role || publishPr ? { role: role ?? 'coder' } : {}),
      ...(repo ? { repo } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      ...(verifyCommands && verifyCommands.length > 0
        ? { verifyCommands }
        : {}),
      ...(verifyCwd ? { verifyCwd } : {}),
      ...(publishPr ? { publishPr } : {}),
      ...(prTitle ? { prTitle } : {}),
      ...(rawStep.input &&
      typeof rawStep.input === 'object' &&
      !Array.isArray(rawStep.input)
        ? { input: withoutDelegation(rawStep.input) }
        : {}),
    });
  }
  if (steps.length === 0) {
    throw new DelegationDraftEmptySteps();
  }
  return steps;
}

/**
 * All agent steps share one sandbox. The first of them decides its repository,
 * and a step with `publishPr` pushes every change in it.
 */
function assertOneSandbox(steps: readonly ExecutionPlanStep[]): void {
  const agentSteps = steps.filter(step => step.kind === 'agent');
  if (new Set(agentSteps.flatMap(step => step.repo ?? [])).size > 1) {
    throw new DelegationDraftFormatInvalid(
      'The agent steps of a plan share one sandbox and cannot use more than one "repo"',
    );
  }
  const repoSteps = agentSteps.filter(step => step.repo);
  if (new Set(repoSteps.flatMap(step => step.baseBranch ?? [])).size > 1) {
    throw new DelegationDraftFormatInvalid(
      'The agent steps of a plan share one sandbox and cannot use more than one "baseBranch"',
    );
  }
  // The sandbox is cloned from one base branch; a later step may leave it out.
  const [first] = repoSteps;
  if (first && !first.baseBranch) {
    throw new DelegationDraftFormatInvalid(
      `Step "${first.title}" names a "repo", which needs "baseBranch"`,
    );
  }
  const publishing = agentSteps.filter(step => step.publishPr);
  if (publishing.length > 1) {
    throw new DelegationDraftFormatInvalid(
      'A plan can have only one agent step with "publishPr"',
    );
  }
  if (
    publishing.length === 1 &&
    agentSteps
      .slice(0, agentSteps.indexOf(publishing[0]))
      .some(step => !step.repo)
  ) {
    throw new DelegationDraftFormatInvalid(
      `Step "${publishing[0].title}" sets "publishPr", which needs "repo" on every agent step before it`,
    );
  }
}

/**
 * The tools that exist and that the administrator allows. A direct write tool
 * is also an allowed tool.
 */
function clampTools(
  raw: RawExecutionPlanDraft,
  options: PlanLimits,
): { allowedTools: string[]; directWriteTools: string[] } {
  const { upperBound } = options;
  const available = new Set(options.availableTools.map(tool => tool.id));
  const isOffered = (id: string) =>
    available.has(id) &&
    !options.policyDeniedToolIds.has(id) &&
    !matchesAnyToolPattern(id, options.delegationDeny) &&
    matchesAnyToolPattern(id, upperBound.allowedTools);

  const allowedTools = new Set(
    raw.allowedTools.map(id => id.trim()).filter(isOffered),
  );
  const directWriteTools = new Set(
    raw.directWriteTools
      .map(id => id.trim())
      .filter(
        id =>
          isOffered(id) &&
          matchesAnyToolPattern(id, upperBound.directWriteTools),
      ),
  );
  return {
    allowedTools: [...new Set([...allowedTools, ...directWriteTools])],
    directWriteTools: [...directWriteTools],
  };
}

function clampBudget(
  requested: Partial<DelegationBudget>,
  stepCount: number,
  max: DelegationBudget,
): DelegationBudget {
  return {
    maxTotalTokens: clampLimit(requested.maxTotalTokens, 1, max.maxTotalTokens),
    maxToolCalls: clampLimit(requested.maxToolCalls, 1, max.maxToolCalls),
    maxSteps: clampLimit(requested.maxSteps, stepCount, max.maxSteps),
    maxWallClockSeconds: clampLimit(
      requested.maxWallClockSeconds,
      60,
      max.maxWallClockSeconds,
    ),
  };
}

/** `delegation` is filled in when the workflow starts, never by the model. */
function withoutDelegation(input: JsonObject): JsonObject {
  const { delegation: _delegation, ...rest } = input;
  return rest;
}
