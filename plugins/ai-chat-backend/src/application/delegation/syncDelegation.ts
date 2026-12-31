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
  ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationWorkflowFinalResult,
  DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  DelegationNotFound,
  DelegationWorkflowError,
  hasDelegationEnded,
} from '../../domain';
import { withTimeout } from '../abort';
import type {
  DelegationWorkflowRecord,
  DeliverReportIdempotentResult,
} from '../ports/DelegationStore';
import { formatDelegationReport } from './delegationReport';
import { safeParseStoredPlan, toPublicSummary } from './delegationViews';
import type { DelegationServiceOptions } from './options';

/** Default per-query timeout for Temporal status queries on hot paths (ms). */
export const DEFAULT_STATUS_QUERY_TIMEOUT_MS = 2_500;
/** Default total wall-clock budget for batch fallback reconciliation (ms). */
export const DEFAULT_RECONCILE_BUDGET_MS = 5_000;
/** Default maximum concurrent Temporal status queries during reconciliation. */
export const DEFAULT_RECONCILE_CONCURRENCY = 3;

/** What the workflow sends when its result is final. */
export type DeliverDelegationResultInput = {
  delegationId: string;
  owner: string;
  conversationId: string;
  status: DelegationWorkflowFinalResult['status'];
  summary: string;
  reason?: string;
  workspaceId?: string;
  usedTokens?: number;
  toolCalls?: number;
  executionMs?: number;
  circuitBreakerTripped?: boolean;
  lostWorktreeStepId?: string;
  steps?: Array<{
    stepId: string;
    title: string;
    kind?: 'agent' | 'workflow';
    entityRef?: string;
    status: string;
    summary?: string;
    error?: string;
  }>;
};

/**
 * Asks Temporal for the state of a delegation that has not ended, stores it,
 * and returns the delegation as the API gives it. With
 * `deliverFallbackReport`, a final result that has no report yet is written to
 * the conversation too, also for a delegation that ended.
 */
export async function refreshRecordFromWorkflow(
  deps: DelegationServiceOptions,
  record: DelegationWorkflowRecord,
  options: { deliverFallbackReport: boolean; timeoutMs?: number },
): Promise<ChatDelegationSummary> {
  const plan = safeParseStoredPlan(record.planJson);
  const shouldQuery =
    !hasDelegationEnded(record.status) ||
    (options.deliverFallbackReport && !record.reportDeliveredAt);
  if (!shouldQuery) {
    return toPublicSummary(record, undefined, plan);
  }

  const timeoutMs =
    options.timeoutMs ??
    deps.statusQueryTimeoutMs ??
    DEFAULT_STATUS_QUERY_TIMEOUT_MS;
  let live: DelegationWorkflowStatusSnapshot | undefined;
  try {
    live = await withTimeout(
      deps.workflowClient.getStatus({
        workflowId: record.workflowId,
      }),
      timeoutMs,
    );
  } catch (error) {
    deps.logger.warn(
      `Could not query status for delegation workflow ${record.workflowId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return toPublicSummary(record, undefined, plan);
  }

  const nowIso = deps.clock.now().toISOString();
  if (!live) {
    if (hasDelegationEnded(record.status)) {
      return toPublicSummary(record, undefined, plan);
    }
    const lost = asLost(record, plan, nowIso);
    await saveSnapshot(deps, lost);
    return toPublicSummary(lost, undefined, plan);
  }

  const merged = mergeLiveStatus(record, live, nowIso);
  await saveSnapshot(deps, merged);
  if (options.deliverFallbackReport && !record.reportDeliveredAt) {
    const written = await deliverFallbackReport(deps, merged, live, nowIso);
    if (written) merged.reportDeliveredAt = nowIso;
  }
  return toPublicSummary(merged, { ...live, status: merged.status }, plan);
}

/**
 * Fallback report reconciliation called once when the owner opens a
 * conversation (`GET /sessions/:id`). Queries Temporal once for any
 * delegation in that session without a delivered report and idempotently
 * appends the finalized report if available. Bounded by per-query timeout,
 * total wall-clock latency budget, and capped concurrency so a slow Temporal
 * cluster never blocks opening a session.
 */
export async function reconcileFallbackReports(
  deps: DelegationServiceOptions,
  input: { sessionId: string; ownerRef: string },
): Promise<void> {
  const records = await deps.store.listRecordsBySession(input);
  const pending = records.filter(record => !record.reportDeliveredAt);
  if (pending.length === 0) return;

  const queryTimeoutMs =
    deps.statusQueryTimeoutMs ?? DEFAULT_STATUS_QUERY_TIMEOUT_MS;
  const budgetMs = deps.reconcileBudgetMs ?? DEFAULT_RECONCILE_BUDGET_MS;
  const concurrency = Math.max(
    1,
    deps.reconcileConcurrency ?? DEFAULT_RECONCILE_CONCURRENCY,
  );
  const deadline = Date.now() + budgetMs;
  let cursor = 0;
  let budgetExhaustedLogged = false;

  const worker = async () => {
    while (cursor < pending.length) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        if (!budgetExhaustedLogged) {
          budgetExhaustedLogged = true;
          deps.logger.warn(
            `Fallback delegation reconciliation latency budget (${budgetMs}ms) exhausted for session ${
              input.sessionId
            }; skipping remaining ${pending.length - cursor} record(s)`,
          );
        }
        return;
      }
      const record = pending[cursor];
      cursor += 1;
      try {
        await refreshRecordFromWorkflow(deps, record, {
          deliverFallbackReport: true,
          timeoutMs: Math.max(1, Math.min(queryTimeoutMs, remainingMs)),
        });
      } catch (error) {
        deps.logger.warn(
          `Fallback delegation status check failed for ${record.workflowId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, pending.length) }, () =>
      worker(),
    ),
  );
}

/** Maximum concurrent Temporal status queries of a list across sessions. */
export const OWNER_LIST_CONCURRENCY = 4;

/**
 * Asks Temporal for the state of delegations of any session and gives them as
 * the API does, in the order given. Bounded as the reconciliation of one
 * session is; a delegation that could not be asked, or for which the time ran
 * out, is given as it was stored.
 */
export async function refreshOwnerRecords(
  deps: DelegationServiceOptions,
  records: readonly DelegationWorkflowRecord[],
): Promise<ChatDelegationSummary[]> {
  const summaries = records.map(record =>
    toPublicSummary(record, undefined, safeParseStoredPlan(record.planJson)),
  );
  const queryTimeoutMs =
    deps.statusQueryTimeoutMs ?? DEFAULT_STATUS_QUERY_TIMEOUT_MS;
  const budgetMs = deps.reconcileBudgetMs ?? DEFAULT_RECONCILE_BUDGET_MS;
  const deadline = Date.now() + budgetMs;
  let cursor = 0;

  const worker = async () => {
    while (cursor < records.length) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) return;
      const index = cursor;
      cursor += 1;
      try {
        summaries[index] = await refreshRecordFromWorkflow(
          deps,
          records[index],
          {
            deliverFallbackReport: false,
            timeoutMs: Math.max(1, Math.min(queryTimeoutMs, remainingMs)),
          },
        );
      } catch (error) {
        deps.logger.warn(
          `Delegation status check failed for ${records[index].workflowId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(OWNER_LIST_CONCURRENCY, records.length) },
      () => worker(),
    ),
  );
  return summaries;
}

/** Whether a delegation of the session still runs, after asking Temporal. */
export async function hasActiveDelegation(
  deps: DelegationServiceOptions,
  sessionId: string,
): Promise<boolean> {
  if (!(await deps.store.hasActiveRecordForSession(sessionId))) {
    return false;
  }
  const active = await deps.store.listActiveRecordsBySession(sessionId);
  const queryTimeoutMs =
    deps.statusQueryTimeoutMs ?? DEFAULT_STATUS_QUERY_TIMEOUT_MS;
  const budgetMs = deps.reconcileBudgetMs ?? DEFAULT_RECONCILE_BUDGET_MS;
  const concurrency = Math.max(
    1,
    deps.reconcileConcurrency ?? DEFAULT_RECONCILE_CONCURRENCY,
  );
  const deadline = Date.now() + budgetMs;
  let cursor = 0;

  const worker = async () => {
    while (cursor < active.length) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) return;
      const record = active[cursor];
      cursor += 1;
      await refreshRecordFromWorkflow(deps, record, {
        deliverFallbackReport: false,
        timeoutMs: Math.max(1, Math.min(queryTimeoutMs, remainingMs)),
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, active.length) }, () =>
      worker(),
    ),
  );
  return deps.store.hasActiveRecordForSession(sessionId);
}

/**
 * Called by the `ai-chat:deliver-delegation-result` Backstage Action.
 * Verifies record ownership + conversation binding AND queries Temporal
 * `delegationStatus` to confirm `resultFinalized === true` before appending
 * the report assistant item idempotently.
 */
export async function deliverResult(
  deps: DelegationServiceOptions,
  input: {
    authenticatedOwnerRef: string;
    payload: DeliverDelegationResultInput;
  },
): Promise<DeliverReportIdempotentResult> {
  const { authenticatedOwnerRef, payload } = input;
  if (authenticatedOwnerRef !== payload.owner) {
    throw new DelegationWorkflowError(
      'Authenticated user does not match delegation owner',
      403,
    );
  }

  const record = await deps.store.getRecord(payload.delegationId);
  if (!record) {
    throw new DelegationNotFound(payload.delegationId);
  }
  if (
    record.ownerRef !== authenticatedOwnerRef ||
    record.sessionId !== payload.conversationId
  ) {
    throw new DelegationWorkflowError(
      'Delegation does not belong to the authenticated owner and conversation',
      403,
    );
  }

  const live = await deps.workflowClient.getStatus({
    workflowId: record.workflowId,
  });
  if (!live || !live.resultFinalized) {
    throw new DelegationWorkflowError(
      `Delegation workflow ${record.workflowId} has not finalized its result`,
      409,
    );
  }
  if (live.owner !== authenticatedOwnerRef) {
    throw new DelegationWorkflowError(
      'Workflow owner does not match authenticated user',
      403,
    );
  }

  // The workflow itself is the source; the payload only fills in what it
  // leaves out.
  const { finalResult } = live;
  const trippedAt =
    finalResult?.circuitBreakerTrippedAt ?? live.circuitBreakerTrippedAt;
  return deliverReport(deps, record, {
    status: finalResult?.status ?? payload.status,
    summary: finalResult?.summary ?? payload.summary,
    reason: finalResult?.reason ?? payload.reason,
    workspaceId: finalResult?.workspaceId ?? payload.workspaceId,
    steps: finalResult?.steps ?? payload.steps,
    currentStepIndex: live.currentStepIndex,
    completedSteps: live.completedSteps,
    failedSteps: live.failedSteps,
    usedTokens: finalResult?.usedTokens ?? payload.usedTokens,
    inputTokens: finalResult?.inputTokens,
    cachedInputTokens: finalResult?.cachedInputTokens,
    cacheWriteTokens: finalResult?.cacheWriteTokens,
    toolCalls: finalResult?.toolCalls ?? payload.toolCalls,
    executionMs: finalResult?.executionMs ?? payload.executionMs,
    circuitBreakerTripped:
      finalResult?.circuitBreakerTripped ??
      payload.circuitBreakerTripped ??
      false,
    circuitBreakerTrippedAt: toIso(trippedAt),
    lostWorktreeStepId:
      finalResult?.lostWorktreeStepId ?? payload.lostWorktreeStepId,
    deliveredAt: deps.clock.now().toISOString(),
  });
}

/** Writes the final result, when there is one. True when the report is there. */
async function deliverFallbackReport(
  deps: DelegationServiceOptions,
  record: DelegationWorkflowRecord,
  live: DelegationWorkflowStatusSnapshot,
  nowIso: string,
): Promise<boolean> {
  const { finalResult } = live;
  if (!live.resultFinalized || !finalResult) return false;
  const result = await deliverReport(deps, record, {
    status: finalResult.status,
    summary: finalResult.summary,
    reason: finalResult.reason,
    workspaceId: finalResult.workspaceId ?? record.workspaceId,
    steps: finalResult.steps,
    currentStepIndex: live.currentStepIndex,
    completedSteps: live.completedSteps,
    failedSteps: live.failedSteps,
    usedTokens: Math.max(record.usedTokens, finalResult.usedTokens),
    inputTokens: finalResult.inputTokens,
    cachedInputTokens: finalResult.cachedInputTokens,
    cacheWriteTokens: finalResult.cacheWriteTokens,
    toolCalls: Math.max(record.toolCalls, finalResult.toolCalls),
    executionMs: Math.max(record.executionMs, finalResult.executionMs),
    circuitBreakerTripped:
      record.circuitBreakerTripped || finalResult.circuitBreakerTripped,
    circuitBreakerTrippedAt: record.circuitBreakerTrippedAt,
    lostWorktreeStepId: finalResult.lostWorktreeStepId,
    deliveredAt: nowIso,
  });
  return result.delivered || result.alreadyDelivered;
}

/** Writes the report to the conversation once, and ends the record. */
async function deliverReport(
  deps: DelegationServiceOptions,
  record: DelegationWorkflowRecord,
  report: Omit<Parameters<typeof formatDelegationReport>[0], 'goal'> & {
    status: DelegationWorkflowFinalResult['status'];
    currentStepIndex?: number;
    completedSteps?: number;
    failedSteps?: number;
    executionMs?: number;
    circuitBreakerTripped: boolean;
    circuitBreakerTrippedAt?: string;
    deliveredAt: string;
  },
): Promise<DeliverReportIdempotentResult> {
  return deps.store.deliverReportIdempotent({
    delegationId: record.id,
    sessionId: record.sessionId,
    status: report.status,
    reportText: formatDelegationReport({ ...report, goal: record.goal }),
    summary: report.summary,
    endReason: report.reason,
    workspaceId: report.workspaceId,
    currentStepIndex: report.currentStepIndex,
    completedSteps: report.completedSteps,
    failedSteps: report.failedSteps,
    usedTokens: report.usedTokens ?? 0,
    toolCalls: report.toolCalls ?? 0,
    executionMs: report.executionMs ?? 0,
    circuitBreakerTripped: report.circuitBreakerTripped,
    circuitBreakerTrippedAt: report.circuitBreakerTrippedAt,
    deliveredAt: report.deliveredAt,
  });
}

/** Temporal does not know the workflow any more, so the delegation ended. */
function asLost(
  record: DelegationWorkflowRecord,
  plan: ExecutionPlan | undefined,
  nowIso: string,
): DelegationWorkflowRecord {
  return {
    ...record,
    status: plan?.expiresAt && plan.expiresAt <= nowIso ? 'expired' : 'failed',
    endReason: 'workflow_not_found',
    updatedAt: nowIso,
  };
}

/**
 * The record with the live state. A counter never goes down and a tripped
 * circuit breaker stays tripped: a workflow that closed can answer with zeros.
 */
function mergeLiveStatus(
  record: DelegationWorkflowRecord,
  live: DelegationWorkflowStatusSnapshot,
  nowIso: string,
): DelegationWorkflowRecord {
  const status = closedWithoutResult(live) ? 'failed' : live.status;
  return {
    ...record,
    status,
    workspaceId:
      live.finalResult?.workspaceId ?? live.workspaceId ?? record.workspaceId,
    summary: live.finalResult?.summary ?? record.summary,
    endReason: endReasonOf(record, live),
    currentStepIndex: live.currentStepIndex,
    completedSteps: live.completedSteps,
    failedSteps: live.failedSteps,
    usedTokens: Math.max(record.usedTokens, live.usedTokens),
    toolCalls: Math.max(record.toolCalls, live.toolCalls),
    executionMs: Math.max(record.executionMs, live.executionMs),
    circuitBreakerTripped:
      record.circuitBreakerTripped || live.circuitBreakerTripped,
    circuitBreakerTrippedAt:
      toIso(live.circuitBreakerTrippedAt) ?? record.circuitBreakerTrippedAt,
    updatedAt: nowIso,
  };
}

function closedWithoutResult(live: DelegationWorkflowStatusSnapshot): boolean {
  return live.status === 'completed' && !live.resultFinalized;
}

function endReasonOf(
  record: DelegationWorkflowRecord,
  live: DelegationWorkflowStatusSnapshot,
): string | undefined {
  const reason = live.finalResult?.reason;
  if (reason !== undefined) return reason;
  if (closedWithoutResult(live)) {
    return 'workflow_closed_without_result';
  }
  if (hasDelegationEnded(live.status) && !live.resultFinalized) {
    return record.endReason ?? 'workflow_ended_without_result';
  }
  return record.endReason;
}

function saveSnapshot(
  deps: DelegationServiceOptions,
  record: DelegationWorkflowRecord,
): Promise<void> {
  return deps.store.updateRecordSnapshot({
    id: record.id,
    status: record.status,
    workspaceId: record.workspaceId,
    summary: record.summary,
    endReason: record.endReason,
    currentStepIndex: record.currentStepIndex,
    completedSteps: record.completedSteps,
    failedSteps: record.failedSteps,
    usedTokens: record.usedTokens,
    toolCalls: record.toolCalls,
    executionMs: record.executionMs,
    circuitBreakerTripped: record.circuitBreakerTripped,
    circuitBreakerTrippedAt: record.circuitBreakerTrippedAt,
    updatedAt: record.updatedAt,
  });
}

function toIso(epochMs: number | undefined): string | undefined {
  return epochMs === undefined ? undefined : new Date(epochMs).toISOString();
}
