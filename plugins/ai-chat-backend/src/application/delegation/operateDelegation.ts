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
  AppendDelegationMessageResponse,
  ApproveDelegationStepResponse,
  ChatDelegationSummary,
  StopDelegationResponse,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationWorkflowError } from '../../domain';
import {
  requireOwnDelegation,
  requireOwnSession,
  type InSession,
  type OnDelegation,
} from './checks';
import type { DelegationServiceOptions } from './options';
import { refreshRecordFromWorkflow } from './syncDelegation';

export type ApproveStepInput = OnDelegation & {
  stepId: string;
  decision: 'approve' | 'reject';
  reason?: string;
  inputHash?: string;
};

/**
 * Lists delegations for the owning session, querying Temporal once for
 * active or undelivered workflows to reflect live status without delivering
 * fallback reports (report reconciliation runs on `GET /sessions/:id`).
 */
export async function listDelegations(
  deps: DelegationServiceOptions,
  input: InSession,
): Promise<ChatDelegationSummary[]> {
  const session = await requireOwnSession(deps, input);
  const records = await deps.store.listRecordsBySession({
    sessionId: session.id,
    ownerRef: session.ownerRef,
  });

  const summaries: ChatDelegationSummary[] = [];
  for (const record of records) {
    summaries.push(
      await refreshRecordFromWorkflow(deps, record, {
        deliverFallbackReport: false,
      }),
    );
  }
  return summaries;
}

export async function approveStep(
  deps: DelegationServiceOptions,
  input: ApproveStepInput,
): Promise<ApproveDelegationStepResponse> {
  const record = await requireOwnDelegation(deps, input);
  try {
    return await deps.workflowClient.approveStep({
      workflowId: record.workflowId,
      stepId: input.stepId,
      decision: input.decision,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.inputHash ? { inputHash: input.inputHash } : {}),
      decidedBy: input.principal.userRef,
    });
  } catch (error) {
    throw wrapWorkflowUpdateError(error);
  }
}

export async function appendMessage(
  deps: DelegationServiceOptions,
  input: OnDelegation & { message: string },
): Promise<AppendDelegationMessageResponse> {
  const record = await requireOwnDelegation(deps, input);
  try {
    return await deps.workflowClient.appendMessage({
      workflowId: record.workflowId,
      message: input.message,
      from: input.principal.userRef,
      sentAt: deps.clock.now().toISOString(),
    });
  } catch (error) {
    throw wrapWorkflowUpdateError(error);
  }
}

export async function stopDelegation(
  deps: DelegationServiceOptions,
  input: OnDelegation & { reason?: string },
): Promise<StopDelegationResponse> {
  const record = await requireOwnDelegation(deps, input);
  try {
    await deps.workflowClient.stopDelegation({
      workflowId: record.workflowId,
      reason: input.reason ?? 'Stopped by owner',
      stoppedBy: input.principal.userRef,
    });
  } catch (error) {
    throw wrapWorkflowUpdateError(error);
  }
  return {
    delegation: await refreshRecordFromWorkflow(deps, record, {
      deliverFallbackReport: false,
    }),
  };
}

/** The workflow refused the change; its own message is in the cause. */
function wrapWorkflowUpdateError(error: unknown): Error {
  if (error instanceof DelegationWorkflowError) return error;
  const cause = (error as { cause?: { message?: string } })?.cause;
  let message: string;
  if (typeof cause?.message === 'string' && cause.message) {
    message = cause.message;
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }
  return new DelegationWorkflowError(message, 409);
}
