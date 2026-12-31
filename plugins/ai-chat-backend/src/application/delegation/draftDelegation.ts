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

import { decidePolicy } from '@kwkevinchan/ai-chat-harness';
import type {
  DelegationDraft,
  ExecutionPlan,
  ProposeDelegationPlanResponse,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DelegationDraftConflict,
  DelegationDraftUserMessageMissing,
  evaluateAutoApproveEligibility,
  hasDelegationEnded,
  matchesEntityDenyList,
  MAX_REUSABLE_WORKSPACES,
  type DelegationPlanOrigin,
  type DraftAvailableTool,
  type DraftWorkflow,
  type Session,
} from '../../domain';
import { withTimeout } from '../abort';
import { createAuthorizationUrl } from './authorizeDelegation';
import {
  assertNotDelegated,
  requireDraftOf,
  requireOfflineAuth,
  requireOwnSession,
  type InSession,
  type OnDraft,
} from './checks';
import { toPublicDraft } from './delegationViews';
import { readConversation, readLatestUserMessage } from './draftConversation';
import type { DelegationServiceOptions } from './options';
import { buildWorkflowSteps } from './startDelegation';
import {
  DEFAULT_RECONCILE_BUDGET_MS,
  DEFAULT_STATUS_QUERY_TIMEOUT_MS,
} from './syncDelegation';

/** How long a draft waits for the confirmation (30 minutes). */
const DRAFT_EXPIRY_SECONDS = 1800;

/** How many recent delegations of a user the circuit breaker check reads. */
const MAX_RECENT_DELEGATIONS = 20;

export type ProposePlanInput = InSession & {
  /**
   * Lets the draft use the recent messages too, not only the latest one of
   * the user. Such a plan is never approved automatically.
   */
  includeConversation?: boolean;
  signal?: AbortSignal;
  /** The chat run, when the draft was started from one. */
  runId?: string;
};

/**
 * Drafts a plan from what is stored in the session. The user confirms it on a
 * card, or signs in at once when every condition of the automatic approval
 * holds.
 */
export async function proposePlan(
  deps: DelegationServiceOptions,
  input: ProposePlanInput,
): Promise<ProposeDelegationPlanResponse> {
  assertNotDelegated(input.principal);
  const offlineAuth = requireOfflineAuth(deps);
  const session = await requireOwnSession(deps, input);

  const {
    plan: drafted,
    origin,
    availableTools,
  } = await draftPlan(deps, session, input);
  const now = deps.clock.now();
  const plan: ExecutionPlan = {
    ...drafted,
    expiresAt: new Date(
      now.getTime() + drafted.ttlSeconds * 1000,
    ).toISOString(),
  };

  const hasAutoApprovePermission =
    (await deps.access.canAutoApproveDelegation?.(input.principal)) ?? false;
  const { eligible, skippedReasons } = evaluateAutoApproveEligibility({
    plan,
    origin,
    hasAutoApprovePermission,
    sessionAutoApproveDelegation: session.autoApproveDelegation === true,
    autoApproveTemplate: deps.autoApprove,
    availableTools,
    toolCategories: deps.toolCategories,
    hasRecentCircuitBreakerTrip: await hasRecentCircuitBreakerTrip(
      deps,
      session.ownerRef,
      now,
    ),
  });

  const planJson = JSON.stringify(plan);
  const planHash = deps.offlineAuthPort.sha256Hex(planJson);
  if (eligible) {
    // Only a check: the steps are built again when the workflow starts.
    await buildWorkflowSteps(deps, plan, input.principal.credentials);
  }
  const draft = await deps.store.createDraft({
    id: deps.ids.next(),
    rootSessionId: session.id,
    ownerRef: session.ownerRef,
    origin,
    planJson,
    planHash,
    status: eligible ? 'auto_approve_pending' : 'awaiting_confirm',
    expiresAt: new Date(
      now.getTime() + DRAFT_EXPIRY_SECONDS * 1000,
    ).toISOString(),
    createdAt: now.toISOString(),
  });
  if (!eligible) {
    return {
      mode: 'awaiting_confirm',
      plan,
      draft: toPublicDraft(draft, plan),
      autoApproveSkippedReasons: skippedReasons,
    };
  }
  try {
    const { authorizationUrl } = await createAuthorizationUrl(
      deps,
      offlineAuth,
      {
        draftId: draft.id,
        sessionId: session.id,
        ownerRef: session.ownerRef,
        plan,
        now,
      },
    );
    return { mode: 'auto_approved', plan, authorizationUrl };
  } catch (error) {
    await deps.store
      .demoteAutoApprovePendingDraft({
        draftId: draft.id,
        nowIso: deps.clock.now().toISOString(),
      })
      .catch(() => {});
    throw error;
  }
}

export async function listDrafts(
  deps: DelegationServiceOptions,
  input: InSession,
): Promise<DelegationDraft[]> {
  const session = await requireOwnSession(deps, input);
  const records = await deps.store.listAwaitingDrafts({
    rootSessionId: session.id,
    ownerRef: session.ownerRef,
    nowIso: deps.clock.now().toISOString(),
  });
  return records.map(record => toPublicDraft(record));
}

export async function rejectDraft(
  deps: DelegationServiceOptions,
  input: OnDraft,
): Promise<void> {
  assertNotDelegated(input.principal);
  const session = await requireOwnSession(deps, input);
  const rejected = await deps.store.rejectDraft({
    draftId: input.draftId,
    rootSessionId: session.id,
    ownerRef: session.ownerRef,
    nowIso: deps.clock.now().toISOString(),
  });
  if (rejected) return;
  const existing = await requireDraftOf(deps, session, input.draftId);
  throw new DelegationDraftConflict(input.draftId, existing.status);
}

/** Gives the drafting model what it may know, and returns its plan. */
async function draftPlan(
  deps: DelegationServiceOptions,
  session: Session,
  input: ProposePlanInput,
): Promise<{
  plan: ExecutionPlan;
  origin: DelegationPlanOrigin;
  availableTools: DraftAvailableTool[];
}> {
  const forkedUpToSeq = session.forkedCopiedUpToSeq ?? 0;
  const latest = await readLatestUserMessage(
    deps.items,
    session.id,
    forkedUpToSeq,
  );
  if (!latest) {
    throw new DelegationDraftUserMessageMissing(session.id);
  }
  const conversation = input.includeConversation
    ? await readConversation(deps.items, session.id, forkedUpToSeq, latest.seq)
    : undefined;

  const agent = await deps.agents.agent(session.agentId);
  const model = deps.models.forAgent(agent);
  const { availableTools, policyDeniedToolIds } = await listDraftTools(
    deps,
    session,
    input,
  );
  const { credentials } = input.principal;
  const { targetResolver } = deps;
  const workflows = await readableWorkflows(deps, credentials);
  // The most there can be, so that any workspace the chat listed is in it.
  const availableWorkspaces = await deps.store.listReusableWorkspaces(
    session.ownerRef,
    { sessionId: session.id, limit: MAX_REUSABLE_WORKSPACES },
  );

  const plan = await deps.drafter.execute({
    input: {
      userTurnText: latest.text,
      upperBound: deps.upperBound,
      availableTools,
      maxStepsPerChain: deps.maxStepsPerChain,
      defaultPlanTtlSeconds: deps.defaultPlanTtlSeconds,
      denyEntities: deps.denyEntities,
      ...(session.entityRef ? { sessionEntityRef: session.entityRef } : {}),
      ...(conversation ? { conversation } : {}),
      ...(workflows.length > 0 ? { workflows } : {}),
      ...(availableWorkspaces.length > 0 ? { availableWorkspaces } : {}),
    },
    model,
    sessionId: session.id,
    delegationDeny: deps.delegationDeny,
    policyDeniedToolIds,
    brief: {
      instructions: latest.text,
      userMessage: latest.text,
      ...(agent.skills?.length ? { skills: [...agent.skills] } : {}),
    },
    ...(targetResolver
      ? {
          inputSchemaOf: async (entityRef: string) =>
            (
              await targetResolver.describeWorkflow({ entityRef, credentials })
            )?.inputSchema,
        }
      : {}),
    signal: input.signal,
    ...(input.runId ? { runId: input.runId } : {}),
  });
  return {
    plan,
    origin: conversation ? 'other' : 'isolated_user_turn_draft',
    availableTools,
  };
}

/** The tools of the session that the policy of the administrator allows. */
async function listDraftTools(
  deps: DelegationServiceOptions,
  session: Session,
  input: ProposePlanInput,
): Promise<{
  availableTools: DraftAvailableTool[];
  policyDeniedToolIds: ReadonlySet<string>;
}> {
  const policy = await deps.agents.policy();
  const tools = await deps.tools.list(
    {
      sessionId: session.id,
      runId: 'delegation-draft',
      principal: input.principal,
      ...(session.entityRef ? { sessionEntityRef: session.entityRef } : {}),
    },
    ...(input.signal ? [{ signal: input.signal }] : []),
  );

  const policyDeniedToolIds = new Set<string>();
  const availableTools: DraftAvailableTool[] = [];
  for (const tool of tools) {
    if (decidePolicy(tool, policy) === 'deny') {
      policyDeniedToolIds.add(tool.id);
      continue;
    }
    const category = deps.toolCategories[tool.id];
    const summary = deps.toolSummaries?.[tool.id] ?? tool.summary;
    availableTools.push({
      id: tool.id,
      readOnly: tool.readOnly,
      ...(category ? { category } : {}),
      ...(summary ? { summary } : {}),
    });
  }
  return { availableTools, policyDeniedToolIds };
}

/** The listed workflows that the user can read and the deny list allows. */
async function readableWorkflows(
  deps: DelegationServiceOptions,
  credentials: unknown,
): Promise<DraftWorkflow[]> {
  const { targetResolver } = deps;
  if (!targetResolver) return [];
  const refs = (deps.workflows ?? []).filter(
    ref => !matchesEntityDenyList(ref, deps.denyEntities),
  );
  const found = await Promise.all(
    refs.map(async entityRef => {
      try {
        return await targetResolver.describeWorkflow({
          entityRef,
          credentials,
        });
      } catch (error) {
        deps.logger.warn(
          `Could not read workflow ${entityRef} for a plan draft: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return undefined;
      }
    }),
  );
  return found.filter(workflow => workflow !== undefined);
}

/**
 * Checks Auto-Approve condition #5 (no circuit-breaker trip within the
 * cooldown window) by reading recent delegation records and querying Temporal
 * for any recent workflow whose circuit breaker state might not yet be cached.
 */
async function hasRecentCircuitBreakerTrip(
  deps: DelegationServiceOptions,
  ownerRef: string,
  now: Date,
): Promise<boolean> {
  const cutoffMs = now.getTime() - deps.autoApproveCooldownHours * 3600 * 1000;
  const cutoffIso = new Date(cutoffMs).toISOString();
  const recent = await deps.store.listRecentRecordsByOwner({
    ownerRef,
    sinceIso: cutoffIso,
    limit: MAX_RECENT_DELEGATIONS,
  });

  const queryTimeoutMs =
    deps.statusQueryTimeoutMs ?? DEFAULT_STATUS_QUERY_TIMEOUT_MS;
  const budgetMs = deps.reconcileBudgetMs ?? DEFAULT_RECONCILE_BUDGET_MS;
  const deadline = Date.now() + budgetMs;

  for (const record of recent) {
    if (
      record.circuitBreakerTripped &&
      (!record.circuitBreakerTrippedAt ||
        record.circuitBreakerTrippedAt >= cutoffIso)
    ) {
      return true;
    }
    if (hasDelegationEnded(record.status)) continue;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    try {
      const live = await withTimeout(
        deps.workflowClient.getStatus({
          workflowId: record.workflowId,
        }),
        Math.max(1, Math.min(queryTimeoutMs, remainingMs)),
      );
      if (
        live?.circuitBreakerTripped &&
        (live.circuitBreakerTrippedAt ?? now.getTime()) >= cutoffMs
      ) {
        return true;
      }
    } catch {
      // Do not fail drafting on a transient or timed-out status query; keep checking other records.
    }
  }
  return false;
}
