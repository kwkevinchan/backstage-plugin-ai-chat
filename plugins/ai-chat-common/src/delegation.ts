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

/** One budget cap: a positive integer, or `unlimited` for no cap. @public */
export type DelegationBudgetLimit = number | 'unlimited';

/** Shared budget caps frozen into a confirmed delegation plan. @public */
export interface DelegationBudget {
  maxTotalTokens: DelegationBudgetLimit;
  maxToolCalls: DelegationBudgetLimit;
  maxSteps: DelegationBudgetLimit;
  maxWallClockSeconds: DelegationBudgetLimit;
}

/** Brief carried from the conversation into the external delegation workflow. @public */
export interface ExecutionPlanBrief {
  instructions: string;
  userMessage?: string;
  memorySnippets?: string[];
  skills?: string[];
  attachments?: Array<{
    name: string;
    content?: string;
    url?: string;
  }>;
}

/** One planned step with an immutable id, target entityRef, and Definition of Done. @public */
export interface ExecutionPlanStep {
  id: string;
  title: string;
  dod: string;
  kind?: 'agent' | 'workflow';
  /** Target catalog entity reference (shown on confirmation card and checked against denyEntities). */
  entityRef?: string;
  requiresApproval?: boolean;
  instructions?: string;
  role?: 'researcher' | 'coder';
  repo?: string;
  baseBranch?: string;
  verifyCommands?: string[];
  verifyCwd?: string;
  /** Open a pull or merge request with the changes of a `coder` agent step. */
  publishPr?: boolean;
  /** Title of that pull or merge request. */
  prTitle?: string;
  input?: JsonObject;
}

/**
 * Immutable execution plan drafted for a delegated run. After drafting,
 * server-side clamping enforces administrator limits and deny lists before
 * confirmation or auto-approval.
 *
 * @public
 */
export interface ExecutionPlan {
  goal: string;
  brief?: ExecutionPlanBrief;
  /** Existing workspace id to continue, or omitted to create a new workspace. */
  workspaceId?: string;
  steps: ExecutionPlanStep[];
  allowedTools: string[];
  directWriteTools: string[];
  /** Entity references blocked by administrator policy (frozen at confirmation). */
  denyEntities?: string[];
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

/** Lifecycle status of a Temporal-backed delegation workflow. @public */
export type ChatDelegationStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'cancelled'
  | 'timed_out'
  | 'expired';

/** Approval mode used to authorize a delegation. @public */
export type ChatDelegationApprovalMode = 'manual' | 'auto_approved';

/** Pending step approval reported by a running delegation workflow. @public */
export interface DelegationPendingApproval {
  stepId: string;
  title: string;
  entityRef?: string;
  dod?: string;
  /** Input of a workflow step, with secrets redacted. */
  input?: unknown;
  /** Hash of the input of a workflow step, sent back with the decision. */
  inputHash?: string;
  /** True when the step was added after the plan was confirmed. */
  selfAdded?: boolean;
  /** Repository that an agent step works on. */
  repo?: string;
  /** Base branch of that repository. */
  baseBranch?: string;
  /** True when an agent step opens a pull or merge request with its changes. */
  publishPr?: boolean;
  /** Title of that pull or merge request. */
  prTitle?: string;
  requestedAt: string;
  expiresAt: string;
}

/**
 * Child workflow of a delegation that waits for an approval of its own. It is
 * answered on that workflow, not with the approve-step request.
 *
 * @public
 */
export interface DelegationChildApproval {
  workflowId: string;
  runId?: string;
  workflowType?: string;
  namespace?: string;
}

/** Summary of a Temporal-backed delegation for the owning session's delegation list. @public */
export interface ChatDelegationSummary {
  id: string;
  sessionId: string;
  workflowId: string;
  runId?: string;
  taskQueue?: string;
  namespace?: string;
  goal: string;
  status: ChatDelegationStatus;
  approvalMode: ChatDelegationApprovalMode;
  workspaceId?: string;
  queuedForQuota: boolean;
  waitingForApproval?: DelegationPendingApproval;
  waitingForChildApproval?: DelegationChildApproval;
  /** The step that runs or waits for approval. */
  currentStep?: { id: string; title: string; entityRef?: string };
  /** The steps of the confirmed plan with their state. */
  steps?: Array<{
    id: string;
    title: string;
    entityRef?: string;
    status: 'pending' | 'running' | 'waiting_approval' | 'completed' | 'failed';
  }>;
  currentStepIndex: number;
  totalSteps: number;
  completedSteps: number;
  failedSteps: number;
  consecutiveFailures: number;
  circuitBreakerTripped: boolean;
  circuitBreakerTrippedAt?: string;
  usedTokens: number;
  maxTotalTokens: DelegationBudgetLimit;
  toolCalls: number;
  maxToolCalls: DelegationBudgetLimit;
  /**
   * True when a step of the confirmed plan starts another workflow, which a step
   * with `publishPr` does too. `usedTokens`
   * and `toolCalls` then include that workflow, but the maximums do not apply
   * to it, so the two cannot be compared.
   */
  hasWorkflowSteps?: boolean;
  executionMs: number;
  summary?: string;
  endReason?: string;
  reportDeliveredAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Response of `POST /sessions/:id/delegations/draft`. @public */
export interface ProposeDelegationPlanResponse {
  mode: 'awaiting_confirm' | 'auto_approved';
  plan: ExecutionPlan;
  draft?: DelegationDraft;
  delegation?: ChatDelegationSummary;
  /** Authorization URL to redirect the browser when offline token auth is required. */
  authorizationUrl?: string;
  /** Present when auto-approval did not apply and manual confirmation is required. */
  autoApproveSkippedReasons?: string[];
}

/** Request body of `POST /sessions/:id/delegations/drafts/:draftId/authorize`. @public */
export interface AuthorizeDelegationDraftRequest {
  redirectAfter?: string;
}

/** Response of `POST /sessions/:id/delegations/drafts/:draftId/authorize`. @public */
export interface AuthorizeDelegationDraftResponse {
  authorizationUrl: string;
  state: string;
}

/** Response of `POST /sessions/:id/delegations/drafts/:draftId/confirm`. @public */
export interface ConfirmDelegationDraftResponse {
  draft: DelegationDraft;
  delegation: ChatDelegationSummary;
  plan: ExecutionPlan;
}

/** Request body of `POST /sessions/:id/delegations/:delegationId/approve-step`. @public */
export interface ApproveDelegationStepRequest {
  stepId: string;
  decision: 'approve' | 'reject';
  reason?: string;
  /** `inputHash` of the pending approval that was shown. */
  inputHash?: string;
}

/** Response of `POST /sessions/:id/delegations/:delegationId/approve-step`. @public */
export interface ApproveDelegationStepResponse {
  accepted: true;
  stepId: string;
  decision: 'approve' | 'reject';
}

/** Request body of `POST /sessions/:id/delegations/:delegationId/messages`. @public */
export interface AppendDelegationMessageRequest {
  message: string;
}

/** Response of `POST /sessions/:id/delegations/:delegationId/messages`. @public */
export interface AppendDelegationMessageResponse {
  accepted: true;
  totalMessages: number;
}

/** Request body of `POST /sessions/:id/delegations/:delegationId/stop`. @public */
export interface StopDelegationRequest {
  reason?: string;
}

/** Response of `POST /sessions/:id/delegations/:delegationId/stop`. @public */
export interface StopDelegationResponse {
  delegation: ChatDelegationSummary;
}

/** Response of `GET /sessions/:id/delegations/drafts`. @public */
export interface DelegationDraftList {
  items: DelegationDraft[];
}

/** Response of `GET /sessions/:id/delegations`. @public */
export interface ChatDelegationList {
  items: ChatDelegationSummary[];
}
