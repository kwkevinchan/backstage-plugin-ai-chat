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
  ChatDelegationApprovalMode,
  ChatDelegationStatus,
  DelegationDraftStatus,
  DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { DelegationTargetSpec } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type {
  DelegationOfflineAuthConfig,
  DelegationOfflineDegradedReason,
  DraftWorkflow,
  ReusableWorkspace,
} from '../../domain';

/** Port for cryptographic primitives, PKCE generation, JWE sealing, and OAuth code exchange. */
export interface DelegationOfflineAuthPort {
  sha256Hex(value: string): string;
  createPkceChallenge(): {
    state: string;
    codeVerifier: string;
    codeChallenge: string;
  };
  sealOfflineRefreshTicket(
    params: {
      workflowId: string;
      requestedBy: string;
      exp: number;
      trigger: 'user';
      refreshToken: string;
    },
    encryptionKey: Buffer,
  ): string;
  exchangeAuthorizationCode(input: {
    offlineAuth: DelegationOfflineAuthConfig;
    code: string;
    codeVerifier: string;
  }): Promise<{
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
    /** Set when the refresh token is not confirmed as an offline token. */
    degradedReason?: DelegationOfflineDegradedReason;
  }>;
  revokeRefreshToken(input: {
    offlineAuth: DelegationOfflineAuthConfig;
    refreshToken: string;
  }): Promise<void>;
}

/** Port for resolving a catalog `TemporalWorkflow` entityRef into a frozen workflow target. */
export interface DelegationWorkflowTargetResolver {
  resolveTarget(input: {
    entityRef: string;
    credentials?: unknown;
  }): Promise<DelegationTargetSpec>;
  /**
   * Reads what a draft needs to know about a workflow, as the user. Undefined
   * when the user cannot read the entity or it is not a workflow.
   */
  describeWorkflow(input: {
    entityRef: string;
    credentials: unknown;
  }): Promise<DraftWorkflow | undefined>;
}

/** The status of a draft that can still be confirmed. */
export type OpenDraftStatus = 'awaiting_confirm' | 'auto_approve_pending';

export type DelegationDraftRecordStatus =
  | DelegationDraftStatus
  | OpenDraftStatus;

export type DelegationDraftRecord = {
  id: string;
  rootSessionId: string;
  ownerRef: string;
  origin: string;
  planJson: string;
  planHash: string;
  status: DelegationDraftRecordStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

/** A draft that is now confirmed, and its status before that. */
export type ClaimedDraft = {
  draft: DelegationDraftRecord;
  previousStatus: OpenDraftStatus;
};

export type DelegationOAuthStateRecord = {
  state: string;
  draftId: string;
  sessionId: string;
  ownerRef: string;
  codeVerifier: string;
  scopes: string[];
  redirectAfter?: string;
  expiresAt: string;
  createdAt: string;
};

export type DelegationWorkflowRecord = {
  id: string;
  sessionId: string;
  ownerRef: string;
  workflowId: string;
  runId?: string;
  taskQueue?: string;
  namespace?: string;
  goal: string;
  approvalMode: ChatDelegationApprovalMode;
  planJson: string;
  status: ChatDelegationStatus;
  workspaceId?: string;
  summary?: string;
  endReason?: string;
  /** Last known step progress; absent until a live status gave it. */
  currentStepIndex?: number;
  completedSteps?: number;
  failedSteps?: number;
  usedTokens: number;
  maxTotalTokens: DelegationBudgetLimit;
  toolCalls: number;
  maxToolCalls: DelegationBudgetLimit;
  executionMs: number;
  circuitBreakerTripped: boolean;
  circuitBreakerTrippedAt?: string;
  reportDeliveredAt?: string;
  reportItemSeq?: number;
  createdAt: string;
  updatedAt: string;
};

export type DeliverReportIdempotentInput = {
  delegationId: string;
  sessionId: string;
  status: ChatDelegationStatus;
  reportText: string;
  summary?: string;
  endReason?: string;
  workspaceId?: string;
  currentStepIndex?: number;
  completedSteps?: number;
  failedSteps?: number;
  usedTokens?: number;
  toolCalls?: number;
  executionMs?: number;
  circuitBreakerTripped?: boolean;
  circuitBreakerTrippedAt?: string;
  deliveredAt: string;
};

export type DeliverReportIdempotentResult = {
  delivered: boolean;
  alreadyDelivered: boolean;
  itemSeq?: number;
};

/**
 * Persistence port for pre-confirmation delegation drafts, short-lived PKCE
 * OAuth redirect states, and lightweight Temporal workflow index records.
 * Plaintext tokens are never stored here.
 */
export interface DelegationStore {
  createDraft(
    draft: Omit<DelegationDraftRecord, 'status' | 'updatedAt'> & {
      status: OpenDraftStatus;
    },
  ): Promise<DelegationDraftRecord>;

  getDraft(draftId: string): Promise<DelegationDraftRecord | undefined>;

  listAwaitingDrafts(input: {
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord[]>;

  /**
   * The drafts of the owner in every session that wait for a decision, also
   * the ones still in `auto_approve_pending`, the newest first.
   */
  listAwaitingDraftsByOwner(input: {
    ownerRef: string;
    nowIso: string;
    limit: number;
  }): Promise<DelegationDraftRecord[]>;

  claimDraftForConfirmation(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<ClaimedDraft | undefined>;

  revertDraftToAwaitingConfirm(input: {
    draftId: string;
    nowIso: string;
    status: OpenDraftStatus;
  }): Promise<void>;

  /**
   * Downgrades a draft still in `auto_approve_pending` to `awaiting_confirm`
   * when unexpired, or marks it `expired` when `expires_at <= nowIso`.
   */
  demoteAutoApprovePendingDraft(input: {
    draftId: string;
    nowIso: string;
  }): Promise<void>;

  rejectDraft(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<boolean>;

  createOAuthState(state: DelegationOAuthStateRecord): Promise<void>;

  consumeOAuthState(input: {
    state: string;
    nowIso: string;
  }): Promise<DelegationOAuthStateRecord | undefined>;

  createRecord(record: DelegationWorkflowRecord): Promise<void>;

  getRecord(
    delegationId: string,
  ): Promise<DelegationWorkflowRecord | undefined>;

  listRecordsBySession(input: {
    sessionId: string;
    ownerRef: string;
  }): Promise<DelegationWorkflowRecord[]>;

  listActiveRecordsBySession(
    sessionId: string,
  ): Promise<DelegationWorkflowRecord[]>;

  listRecentRecordsByOwner(input: {
    ownerRef: string;
    sinceIso: string;
    limit: number;
  }): Promise<DelegationWorkflowRecord[]>;

  /**
   * The delegations of the owner in every session, in one of `statuses` when
   * given, the latest change first.
   */
  listRecordsByOwner(input: {
    ownerRef: string;
    statuses?: readonly ChatDelegationStatus[];
    limit: number;
  }): Promise<DelegationWorkflowRecord[]>;

  hasActiveRecordForSession(sessionId: string): Promise<boolean>;

  /**
   * The workspaces of the delegations of the owner, one entry each, described
   * by the latest delegation that used it. The ones of `sessionId` come first,
   * then the latest change. At most `limit`, 10 by default and 20 at most.
   *
   * A workspace is left out when it was idle for longer than `idleTtlMs`
   * (7 days), is older than `maxLifetimeMs` (30 days), or its latest
   * delegation ended with an error that says the workspace is gone.
   */
  listReusableWorkspaces(
    ownerRef: string,
    options?: {
      sessionId?: string;
      limit?: number;
      /** Default: the time of the clock of the store. */
      now?: Date;
      idleTtlMs?: number;
      maxLifetimeMs?: number;
    },
  ): Promise<ReusableWorkspace[]>;

  updateRecordSnapshot(input: {
    id: string;
    status: ChatDelegationStatus;
    workspaceId?: string;
    summary?: string;
    endReason?: string;
    currentStepIndex?: number;
    completedSteps?: number;
    failedSteps?: number;
    usedTokens: number;
    toolCalls: number;
    executionMs: number;
    circuitBreakerTripped: boolean;
    circuitBreakerTrippedAt?: string;
    updatedAt: string;
  }): Promise<void>;

  deliverReportIdempotent(
    input: DeliverReportIdempotentInput,
  ): Promise<DeliverReportIdempotentResult>;
}
