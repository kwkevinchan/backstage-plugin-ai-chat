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
  ChatDelegationSummary,
  DelegationDraft,
  ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DelegationWorkflowStatusSnapshot } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { planHasWorkflowSteps } from '../../domain';
import type {
  DelegationDraftRecord,
  DelegationWorkflowRecord,
} from '../ports/DelegationStore';

export function parseStoredPlan(planJson: string): ExecutionPlan {
  return JSON.parse(planJson) as ExecutionPlan;
}

/** The plan of a record, or undefined when it cannot be read. */
export function safeParseStoredPlan(
  planJson: string,
): ExecutionPlan | undefined {
  try {
    return JSON.parse(planJson) as ExecutionPlan;
  } catch {
    return undefined;
  }
}

/** A draft as the API gives it. */
export function toPublicDraft(
  record: DelegationDraftRecord,
  planOverride?: ExecutionPlan,
): DelegationDraft {
  return {
    id: record.id,
    rootSessionId: record.rootSessionId,
    status:
      record.status === 'auto_approve_pending'
        ? 'awaiting_confirm'
        : record.status,
    plan: planOverride ?? parseStoredPlan(record.planJson),
    planHash: record.planHash,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

type SummarySteps = NonNullable<ChatDelegationSummary['steps']>;

/**
 * The steps of the plan with their state, and the one that goes on. Gives
 * nothing when the progress was never read, so that no step is guessed.
 */
function stepProgress(
  plan: ExecutionPlan | undefined,
  status: ChatDelegationSummary['status'],
  live: DelegationWorkflowStatusSnapshot | undefined,
  record: DelegationWorkflowRecord,
): Pick<ChatDelegationSummary, 'currentStep' | 'steps'> {
  if (!plan?.steps.length) return {};
  const currentStepIndex = live?.currentStepIndex ?? record.currentStepIndex;
  const completedSteps = live?.completedSteps ?? record.completedSteps;
  if (currentStepIndex === undefined || completedSteps === undefined) return {};
  const approvalStepId = live?.waitingForApproval?.stepId;

  const stateOf = (
    id: string,
    index: number,
  ): SummarySteps[number]['status'] => {
    if (index < completedSteps) return 'completed';
    const current = index === currentStepIndex;
    if (id === approvalStepId || (status === 'waiting_approval' && current)) {
      return 'waiting_approval';
    }
    if (!current) return 'pending';
    if (status === 'running') return 'running';
    if (status === 'failed' || status === 'timed_out' || status === 'expired') {
      return 'failed';
    }
    return 'pending';
  };

  const steps: SummarySteps = plan.steps.map((step, index) => ({
    id: step.id,
    title: step.title,
    ...(step.entityRef ? { entityRef: step.entityRef } : {}),
    status: stateOf(step.id, index),
  }));
  const goesOn = status === 'running' || status === 'waiting_approval';
  const current = goesOn
    ? steps.find(step => step.id === approvalStepId) ?? steps[currentStepIndex]
    : undefined;
  return {
    steps,
    ...(current
      ? {
          currentStep: {
            id: current.id,
            title: current.title,
            ...(current.entityRef ? { entityRef: current.entityRef } : {}),
          },
        }
      : {}),
  };
}

/** A delegation as the API gives it, with the live state when it is known. */
export function toPublicSummary(
  record: DelegationWorkflowRecord,
  live: DelegationWorkflowStatusSnapshot | undefined,
  plan: ExecutionPlan | undefined,
): ChatDelegationSummary {
  const totalSteps = live?.totalSteps ?? plan?.steps.length ?? 0;
  return {
    id: record.id,
    sessionId: record.sessionId,
    workflowId: record.workflowId,
    ...(record.runId ? { runId: record.runId } : {}),
    ...(record.taskQueue ? { taskQueue: record.taskQueue } : {}),
    ...(record.namespace ? { namespace: record.namespace } : {}),
    goal: record.goal,
    status: live?.status ?? record.status,
    approvalMode: record.approvalMode,
    ...(live?.workspaceId ?? record.workspaceId
      ? { workspaceId: live?.workspaceId ?? record.workspaceId }
      : {}),
    queuedForQuota: live?.queuedForQuota ?? record.status === 'queued',
    ...(live?.waitingForApproval
      ? {
          waitingForApproval: {
            stepId: live.waitingForApproval.stepId,
            title: live.waitingForApproval.title,
            ...(live.waitingForApproval.entityRef
              ? { entityRef: live.waitingForApproval.entityRef }
              : {}),
            ...(live.waitingForApproval.dod
              ? { dod: live.waitingForApproval.dod }
              : {}),
            ...(live.waitingForApproval.input !== undefined
              ? { input: live.waitingForApproval.input }
              : {}),
            ...(live.waitingForApproval.inputHash
              ? { inputHash: live.waitingForApproval.inputHash }
              : {}),
            ...(live.waitingForApproval.selfAdded ? { selfAdded: true } : {}),
            ...(live.waitingForApproval.repo
              ? { repo: live.waitingForApproval.repo }
              : {}),
            ...(live.waitingForApproval.baseBranch
              ? { baseBranch: live.waitingForApproval.baseBranch }
              : {}),
            ...(live.waitingForApproval.publishPr ? { publishPr: true } : {}),
            ...(live.waitingForApproval.prTitle
              ? { prTitle: live.waitingForApproval.prTitle }
              : {}),
            requestedAt: new Date(
              live.waitingForApproval.requestedAt,
            ).toISOString(),
            expiresAt: new Date(
              live.waitingForApproval.expiresAt,
            ).toISOString(),
          },
        }
      : {}),
    ...(live?.waitingForChildApproval
      ? { waitingForChildApproval: { ...live.waitingForChildApproval } }
      : {}),
    ...stepProgress(plan, live?.status ?? record.status, live, record),
    currentStepIndex: live?.currentStepIndex ?? record.currentStepIndex ?? 0,
    totalSteps,
    completedSteps: live?.completedSteps ?? record.completedSteps ?? 0,
    failedSteps: live?.failedSteps ?? record.failedSteps ?? 0,
    consecutiveFailures: live?.consecutiveFailures ?? 0,
    circuitBreakerTripped: Boolean(
      record.circuitBreakerTripped || live?.circuitBreakerTripped,
    ),
    ...(record.circuitBreakerTrippedAt
      ? { circuitBreakerTrippedAt: record.circuitBreakerTrippedAt }
      : {}),
    usedTokens: Math.max(record.usedTokens, live?.usedTokens ?? 0),
    maxTotalTokens: record.maxTotalTokens,
    toolCalls: Math.max(record.toolCalls, live?.toolCalls ?? 0),
    maxToolCalls: record.maxToolCalls,
    // A step with `publishPr` runs as a child workflow, outside the limits of the chain.
    ...(plan &&
    (planHasWorkflowSteps(plan) || plan.steps.some(step => step.publishPr))
      ? { hasWorkflowSteps: true }
      : {}),
    executionMs: Math.max(record.executionMs, live?.executionMs ?? 0),
    ...(record.summary !== undefined ? { summary: record.summary } : {}),
    ...(record.endReason !== undefined ? { endReason: record.endReason } : {}),
    ...(record.reportDeliveredAt
      ? { reportDeliveredAt: record.reportDeliveredAt }
      : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
