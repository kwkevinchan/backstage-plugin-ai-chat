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

import type { JsonObject } from '@backstage/types';

/** Shared budget caps for an entire delegation chain. @public */
export interface DelegationBudget {
  maxTotalTokens: number;
  maxToolCalls: number;
  maxSteps: number;
  maxWallClockSeconds: number;
}

/** One planned step with an immutable id and verifiable Definition of Done. @public */
export interface ExecutionPlanStep {
  id: string;
  title: string;
  dod: string;
}

/**
 * Immutable execution plan drafted for a delegated run. After drafting,
 * server-side clamping strips denied or out-of-bounds tools before confirmation
 * or auto-approval.
 *
 * @public
 */
export interface ExecutionPlan {
  goal: string;
  steps: ExecutionPlanStep[];
  allowedTools: string[];
  directWriteTools: string[];
  budget: DelegationBudget;
  ttlSeconds: number;
  /** Resolved ISO-8601 expiry timestamp shown on the confirmation card. */
  expiresAt?: string;
}

/** Lifecycle status of a pre-confirmation delegation draft. @public */
export type DelegationDraftStatus =
  | 'awaiting_confirm'
  | 'confirmed'
  | 'rejected'
  | 'expired';

/** One delegation execution plan draft waiting for owner confirmation. @public */
export interface DelegationDraft {
  id: string;
  rootSessionId: string;
  status: DelegationDraftStatus;
  plan: ExecutionPlan;
  planHash: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/** Why a delegated tool call was queued for owner approval. @public */
export type DelegationPendingActionReason =
  | 'out_of_plan'
  | 'ask_not_direct_write'
  | 'unrelated_to_dod'
  | 'circuit_breaker_tripped';

/** Lifecycle status of a pending action queued by a delegated run. @public */
export type DelegationPendingActionStatus =
  | 'pending'
  | 'executing'
  | 'executed'
  | 'rejected'
  | 'expired'
  | 'cancelled';

/** One tool call queued for owner approval during a delegated run. @public */
export interface DelegationPendingAction {
  id: string;
  chainId: string;
  delegationId: string;
  rootSessionId: string;
  sourceSessionId: string;
  sourceRunId: string;
  callId: string;
  toolId: string;
  input: JsonObject;
  reason: DelegationPendingActionReason;
  status: DelegationPendingActionStatus;
  decidedBy?: string;
  decidedAt?: string;
  resultStatus?: 'ok' | 'error';
  resultSummary?: JsonObject;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/** Body of `POST /sessions/:id/delegations/draft`. @public */
export interface ProposeDelegationPlanRequest {
  /** Single-turn user request text used to draft the plan in isolation. */
  text: string;
}

/** Response of `POST /sessions/:id/delegations/draft`. @public */
export interface ProposeDelegationPlanResponse {
  mode: 'awaiting_confirm' | 'auto_approved';
  plan: ExecutionPlan;
  draft?: DelegationDraft;
  chainId?: string;
  delegationId?: string;
  /** Present when auto-approval did not apply and manual confirmation is required. */
  autoApproveSkippedReasons?: string[];
}

/** Response of `POST /sessions/:id/delegations/drafts/:draftId/confirm`. @public */
export interface ConfirmDelegationDraftResponse {
  draft: DelegationDraft;
  chainId: string;
  delegationId: string;
  plan: ExecutionPlan;
}

/** Response of `GET /sessions/:id/delegations/drafts`. @public */
export interface DelegationDraftList {
  items: DelegationDraft[];
}

/** Response of `GET /sessions/:id/delegations/pending-actions`. @public */
export interface DelegationPendingActionList {
  items: DelegationPendingAction[];
}

/** Response of `POST /sessions/:id/delegations/pending-actions/approve-all`. @public */
export interface ApproveAllPendingActionsResponse {
  items: DelegationPendingAction[];
}

/** Response of `POST /sessions/:id/delegations/pending-actions/reject-all`. @public */
export interface RejectAllPendingActionsResponse {
  rejectedCount: number;
}
