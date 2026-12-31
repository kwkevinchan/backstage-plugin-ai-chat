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

import {
  mintAsyncTaskGrant,
  type ChatDelegationApprovalMode,
  type ChatDelegationSummary,
  type ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationWorkflowStartInput,
  DelegationWorkflowStepSpec,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  DelegationEntityDenied,
  DelegationIdpTokenRequired,
  DelegationWorkflowError,
  matchesEntityDenyList,
} from '../../domain';
import { withTimeout } from '../abort';
import type { DelegationWorkflowRecord } from '../ports/DelegationStore';
import { deniedEntitiesOf } from './checks';
import { toPublicSummary } from './delegationViews';
import type { DelegationServiceOptions } from './options';

/** Full Backstage action id used by the orchestrator to deliver finalized reports. */
export const DELIVER_DELEGATION_RESULT_ACTION_ID =
  'ai-chat:deliver-delegation-result';

const DEFAULT_COMPENSATION_STOP_TIMEOUT_MS = 5_000;

/**
 * Thrown when `startDelegation` succeeded on Temporal, `store.createRecord`
 * subsequently failed, and compensating `stopDelegation` also failed or timed
 * out. Callers MUST still revoke the offline refresh token and MUST NOT revert
 * the draft back to a retryable status so a duplicate workflow is not started.
 */
export class DelegationCompensationFailedError extends Error {
  readonly workflowId: string;
  readonly delegationId: string;
  readonly persistError: unknown;
  readonly stopError: unknown;

  constructor(input: {
    workflowId: string;
    delegationId: string;
    persistError: unknown;
    stopError: unknown;
  }) {
    const persistMsg =
      input.persistError instanceof Error
        ? input.persistError.message
        : String(input.persistError);
    super(
      `Failed to persist delegation record for workflow ${input.workflowId} and compensation stop failed: ${persistMsg}`,
    );
    this.name = 'DelegationCompensationFailedError';
    this.workflowId = input.workflowId;
    this.delegationId = input.delegationId;
    this.persistError = input.persistError;
    this.stopError = input.stopError;
  }
}

type StartRequest = {
  delegationId: string;
  workflowId: string;
  sessionId: string;
  ownerRef: string;
  plan: ExecutionPlan;
  approvalMode: ChatDelegationApprovalMode;
  sealedTicket: string;
};

/** Starts the external workflow of a confirmed plan and stores its record. */
export async function startWorkflowForPlan(
  deps: DelegationServiceOptions,
  request: StartRequest,
): Promise<ChatDelegationSummary> {
  const ticket = request.sealedTicket.trim();
  if (!ticket) {
    throw new DelegationIdpTokenRequired();
  }
  const { plan } = request;
  const now = deps.clock.now();
  // The catalog is read as this service here: the user is not present, and
  // what the user may read was checked before the sign-in.
  const steps = await buildWorkflowSteps(deps, plan);
  const grant = await mintGrant(deps, request, now);
  const started = await deps.workflowClient.startDelegation({
    workflowId: request.workflowId,
    input: toStartInput(deps, request, { now, steps, grant, ticket }),
  });

  const nowIso = now.toISOString();
  const record: DelegationWorkflowRecord = {
    id: request.delegationId,
    sessionId: request.sessionId,
    ownerRef: request.ownerRef,
    workflowId: started.workflowId,
    runId: started.runId,
    taskQueue: started.taskQueue,
    namespace: started.namespace,
    goal: plan.goal,
    approvalMode: request.approvalMode,
    planJson: JSON.stringify(plan),
    status: 'running',
    ...(plan.workspaceId ? { workspaceId: plan.workspaceId } : {}),
    usedTokens: 0,
    maxTotalTokens: plan.budget.maxTotalTokens,
    toolCalls: 0,
    maxToolCalls: plan.budget.maxToolCalls,
    executionMs: 0,
    circuitBreakerTripped: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  try {
    await deps.store.createRecord(record);
  } catch (persistError) {
    const stopTimeoutMs =
      deps.compensationStopTimeoutMs ?? DEFAULT_COMPENSATION_STOP_TIMEOUT_MS;
    try {
      await withTimeout(
        deps.workflowClient.stopDelegation({
          workflowId: started.workflowId,
          reason:
            'Compensating stop after delegation record persistence failure',
        }),
        stopTimeoutMs,
      );
    } catch (stopError) {
      deps.logger.error(
        'Orphan delegation workflow could not be stopped after record persistence failure',
        {
          workflowId: started.workflowId,
          delegationId: request.delegationId,
          sessionId: request.sessionId,
          persistError:
            persistError instanceof Error
              ? persistError.message
              : String(persistError),
          stopError:
            stopError instanceof Error ? stopError.message : String(stopError),
        },
      );
      throw new DelegationCompensationFailedError({
        workflowId: started.workflowId,
        delegationId: request.delegationId,
        persistError,
        stopError,
      });
    }
    throw persistError;
  }
  return toPublicSummary(record, undefined, plan);
}

function toStartInput(
  deps: DelegationServiceOptions,
  request: StartRequest,
  built: {
    now: Date;
    steps: DelegationWorkflowStepSpec[];
    grant: string | undefined;
    ticket: string;
  },
): DelegationWorkflowStartInput {
  const { plan, ownerRef, sessionId } = request;
  const { now, steps, grant, ticket } = built;
  const { budget, workspaceId } = plan;
  return {
    delegationId: request.delegationId,
    owner: ownerRef,
    workspaceKey: toWorkspaceKey(workspaceId ?? `session-${sessionId}`),
    brief: plan.brief ?? { instructions: plan.goal },
    ...(workspaceId ? { workspace: { workspaceId } } : {}),
    steps,
    limits: {
      maxSteps: budget.maxSteps,
      maxToolCalls: budget.maxToolCalls,
      maxTokens: budget.maxTotalTokens,
      maxExecutionMs:
        budget.maxWallClockSeconds === 'unlimited'
          ? 'unlimited'
          : budget.maxWallClockSeconds * 1000,
      approvalTimeoutMs: deps.approvalTimeoutSeconds * 1000,
      circuitBreakerThreshold: deps.circuitBreakerMaxBlockedCalls,
      denyEntities: deniedEntitiesOf(deps, plan),
    },
    planExpiresAt: plan.expiresAt
      ? Date.parse(plan.expiresAt)
      : now.getTime() + plan.ttlSeconds * 1000,
    createdAt: now.getTime(),
    delegation: {
      requestedBy: ownerRef,
      approvedBy: ownerRef,
      ...(grant ? { grant } : {}),
      ticket,
    },
    quota: { maxConcurrent: deps.maxChainsPerUser },
    resultDelivery: {
      pluginId: 'ai-chat',
      actionId: DELIVER_DELEGATION_RESULT_ACTION_ID,
      conversationId: sessionId,
    },
  };
}

/** The signed proof that the owner approved this workflow. */
async function mintGrant(
  deps: DelegationServiceOptions,
  request: StartRequest,
  now: Date,
): Promise<string | undefined> {
  const { grant } = deps;
  if (!grant) return undefined;
  const expiresAt = new Date(now.getTime() + grant.ttlSeconds * 1000);
  return mintAsyncTaskGrant({
    secret: grant.secret,
    claims: {
      jti: deps.ids.next(),
      requestedBy: request.ownerRef,
      approvedBy: request.ownerRef,
      audience: grant.audience,
      action: grant.action,
      taskId: request.workflowId,
      correlationId: request.delegationId,
      issuedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    },
  });
}

/**
 * The steps as the workflow gets them, each catalog workflow resolved to its
 * target. Throws when a step may not run, so it also checks a plan before the
 * user signs in.
 */
export async function buildWorkflowSteps(
  deps: DelegationServiceOptions,
  plan: ExecutionPlan,
  credentials?: unknown,
): Promise<DelegationWorkflowStepSpec[]> {
  const denyEntities = deniedEntitiesOf(deps, plan);
  const out: DelegationWorkflowStepSpec[] = [];
  for (const step of plan.steps) {
    if (step.entityRef && matchesEntityDenyList(step.entityRef, denyEntities)) {
      throw new DelegationEntityDenied(step.entityRef);
    }
    if (step.kind === 'workflow') {
      if (!step.entityRef) {
        throw new DelegationWorkflowError(
          `Workflow step "${step.id}" must specify a target entityRef`,
          400,
        );
      }
      if (!deps.targetResolver) {
        throw new DelegationWorkflowError(
          `Cannot resolve workflow target "${step.entityRef}" without CatalogService`,
          500,
        );
      }
      const target = await deps.targetResolver.resolveTarget({
        entityRef: step.entityRef,
        credentials,
      });
      out.push({
        kind: 'workflow',
        id: step.id,
        title: step.title,
        entityRef: target.entityRef,
        dod: step.dod,
        ...(step.requiresApproval ? { requiresApproval: true } : {}),
        target,
        input: (step.input as Record<string, unknown> | undefined) ?? {},
      });
    } else {
      out.push({
        kind: 'agent',
        id: step.id,
        title: step.title,
        ...(step.entityRef ? { entityRef: step.entityRef } : {}),
        dod: step.dod,
        ...(step.requiresApproval ? { requiresApproval: true } : {}),
        instructions:
          step.instructions?.trim() || `${step.title}\nDoD: ${step.dod}`,
        ...(step.role ? { role: step.role } : {}),
        ...(step.repo ? { repo: step.repo } : {}),
        ...(step.baseBranch ? { baseBranch: step.baseBranch } : {}),
        ...(step.verifyCommands
          ? { verifyCommands: [...step.verifyCommands] }
          : {}),
        ...(step.verifyCwd ? { verifyCwd: step.verifyCwd } : {}),
        ...(step.publishPr ? { publishPr: true } : {}),
        ...(step.prTitle ? { prTitle: step.prTitle } : {}),
      });
    }
  }
  return out;
}

function toWorkspaceKey(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/, '');
  return normalized.length > 0 ? normalized : 'delegation';
}
