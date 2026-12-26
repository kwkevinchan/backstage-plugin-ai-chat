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
            requestedAt: new Date(
              live.waitingForApproval.requestedAt,
            ).toISOString(),
            expiresAt: new Date(
              live.waitingForApproval.expiresAt,
            ).toISOString(),
          },
        }
      : {}),
    currentStepIndex: live?.currentStepIndex ?? 0,
    totalSteps,
    completedSteps: live?.completedSteps ?? 0,
    failedSteps: live?.failedSteps ?? 0,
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
    ...(plan && planHasWorkflowSteps(plan) ? { hasWorkflowSteps: true } : {}),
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
