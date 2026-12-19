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

/** Lifecycle status shared by `delegation_chains` and `delegations`. */
export type DelegationStatus =
  | 'queued'
  | 'active'
  | 'reporting'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'tripped';

/** Non-terminal statuses eligible for renewal and counted as active grants. */
export const ACTIVE_DELEGATION_STATUSES: readonly DelegationStatus[] = [
  'queued',
  'active',
  'reporting',
];

export type DelegationTerminalStatus =
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'tripped';

export type DelegationUseCase = 'proactive_report' | 'subagent';
export type DelegationApprovalMode =
  | 'manual'
  | 'auto_approved'
  | 'fixed_template';

/**
 * The one asynchronous task a proactive-report chain reports on, and the
 * exact status-action input a report run may read it with.
 */
export type DelegationAsyncTaskBinding = {
  taskId: string;
  sourceId: string;
  toolId: string;
  input: Record<string, string | number | boolean>;
};

/** Row in `delegation_chains`. */
export type DelegationChainRecord = {
  id: string;
  rootSessionId: string;
  ownerRef: string;
  status: DelegationStatus;
  useCase: DelegationUseCase;
  approvalMode: DelegationApprovalMode;
  maxTotalTokens: number;
  maxToolCalls: number;
  maxSteps: number;
  maxWallClockSeconds: number;
  usedTotalTokens: number;
  usedToolCalls: number;
  usedSteps: number;
  blockedCallsCount: number;
  circuitBreakerLimit: number;
  trippedAt?: string;
  unexecutedStepsJson?: string;
  expiresAt: string;
  startedAt?: string;
  endedAt?: string;
  endReason?: string;
  asyncTask?: DelegationAsyncTaskBinding;
  /** Steps the subagent added to its own plan while running. */
  dynamicSteps?: readonly DelegationDynamicStep[];
  createdAt: string;
  updatedAt: string;
};

/**
 * Row in `delegations`. `encryptedRefreshToken` is always a JWE ciphertext or
 * omitted (`NULL` once ended) — never a plaintext token.
 */
export type DelegationRecord = {
  id: string;
  chainId: string;
  parentDelegationId?: string;
  rootSessionId: string;
  childSessionId?: string;
  ownerRef: string;
  depth: number;
  status: DelegationStatus;
  planJson: string;
  planHash: string;
  exchangeClientId: string;
  keycloakSid?: string;
  encryptedRefreshToken?: string;
  lastRenewedAt?: string;
  nextRenewAt?: string;
  reportPending: boolean;
  nextDispatchAt?: string;
  dispatchAttempts: number;
  expiresAt: string;
  endedAt?: string;
  endReason?: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Metadata and ciphertext captured in memory just before clearing a delegation
 * row so the caller can decide whether to invoke Keycloak `/revoke`.
 */
export type ClearedDelegationCredential = {
  delegationId: string;
  chainId: string;
  rootSessionId: string;
  ownerRef: string;
  exchangeClientId: string;
  keycloakSid?: string;
  encryptedRefreshToken: string;
};

export type CreateChainInput = {
  id: string;
  rootSessionId: string;
  ownerRef: string;
  status: DelegationStatus;
  useCase: DelegationUseCase;
  approvalMode: DelegationApprovalMode;
  maxTotalTokens: number;
  maxToolCalls: number;
  maxSteps: number;
  maxWallClockSeconds: number;
  circuitBreakerLimit: number;
  expiresAt: string;
  startedAt?: string;
  asyncTask?: DelegationAsyncTaskBinding;
  createdAt: string;
};

export type CreateDelegationInput = {
  id: string;
  chainId: string;
  parentDelegationId?: string;
  rootSessionId: string;
  childSessionId?: string;
  ownerRef: string;
  depth: number;
  status: DelegationStatus;
  planJson: string;
  planHash: string;
  exchangeClientId: string;
  keycloakSid?: string;
  encryptedRefreshToken: string;
  lastRenewedAt: string;
  nextRenewAt: string;
  expiresAt: string;
  createdAt: string;
};

/**
 * Operations available inside {@link DelegationRepository.withLockedDelegation}.
 * `delegation` reflects the latest persisted row re-read after acquiring the
 * database row lock.
 */
export interface DelegationLockHandle {
  readonly delegation: DelegationRecord;
  updateRenewed(input: {
    encryptedRefreshToken: string;
    keycloakSid?: string;
    lastRenewedAt: string;
    nextRenewAt: string;
    updatedAt: string;
  }): Promise<DelegationRecord>;
  invalidateChain(input: {
    status: DelegationTerminalStatus;
    endReason: string;
    endedAt: string;
  }): Promise<{
    clearedCredentials: ClearedDelegationCredential[];
    delegationIds: string[];
  }>;
}

/** Persistence port for delegation chains and grants. */
export interface DelegationRepository {
  createChainWithRootDelegation(input: {
    chain: CreateChainInput;
    delegation: CreateDelegationInput;
    /** When set for `useCase === 'subagent'`, queues the chain if the owner already has >= this many active/reporting subagent chains. */
    maxActiveSubagentChainsPerUser?: number;
  }): Promise<{
    chain: DelegationChainRecord;
    delegation: DelegationRecord;
    queuedAheadCount?: number;
  }>;

  createChildDelegation(
    input: CreateDelegationInput,
  ): Promise<DelegationRecord>;

  getChain(chainId: string): Promise<DelegationChainRecord | undefined>;

  getDelegation(delegationId: string): Promise<DelegationRecord | undefined>;

  listDelegationsByChain(chainId: string): Promise<DelegationRecord[]>;

  listDueForRenewal(input: {
    now: string;
    limit: number;
    after?: { nextRenewAt: string; id: string };
    excludeClientIds?: readonly string[];
  }): Promise<DelegationRecord[]>;

  /**
   * Acquires a row lock (`SELECT ... FOR UPDATE` on PostgreSQL) on the
   * delegation row inside a transaction, re-reads the latest row, and passes
   * it to `fn`. Returns `undefined` when no such row exists.
   */
  withLockedDelegation<T>(
    delegationId: string,
    fn: (handle: DelegationLockHandle) => Promise<T>,
  ): Promise<T | undefined>;

  /**
   * Cheap single-row check confirming the delegation is still active
   * (`status IN ('queued','active','reporting')`), still holds an encrypted
   * refresh token, and has not passed `expires_at`.
   */
  isActiveGrant(delegationId: string, nowIso: string): Promise<boolean>;

  /**
   * Marks the chain and all its non-terminal delegations with `status` and
   * immediately clears `encrypted_refresh_token = NULL`. Already-terminal
   * chains and delegations are preserved without overwriting `status` or
   * `ended_at`.
   */
  invalidateChain(input: {
    chainId: string;
    status: DelegationTerminalStatus;
    endReason: string;
    endedAt: string;
  }): Promise<{
    chain?: DelegationChainRecord;
    alreadyTerminal: boolean;
    delegationIds: string[];
    clearedCredentials: ClearedDelegationCredential[];
  }>;

  /**
   * Marks the target delegation and all its non-terminal descendants with
   * `status` and clears `encrypted_refresh_token = NULL` in a single
   * transaction.
   */
  revokeDelegationTree(input: {
    delegationId: string;
    status: DelegationTerminalStatus;
    endReason: string;
    endedAt: string;
  }): Promise<{
    chainId?: string;
    rootSessionId?: string;
    ownerRef?: string;
    revokedIds: string[];
    clearedCredentials: ClearedDelegationCredential[];
  }>;

  /**
   * Counts other active delegations (`status IN ('queued','active','reporting')`
   * with a non-null encrypted refresh token) sharing `(owner_ref, keycloak_sid,
   * exchange_client_id)` — or `(owner_ref, exchange_client_id)` when
   * `keycloakSid` is absent.
   */
  countOtherActiveForClient(input: {
    ownerRef: string;
    keycloakSid?: string;
    exchangeClientId: string;
    excludeDelegationIds?: readonly string[];
  }): Promise<number>;

  // ---- Drafts (pre-confirmation) ----

  createDraft(
    input: CreateDelegationDraftInput,
  ): Promise<DelegationDraftRecord>;

  getDraft(draftId: string): Promise<DelegationDraftRecord | undefined>;

  listAwaitingDrafts(input: {
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord[]>;

  claimDraftForConfirmation(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord | undefined>;

  revertDraftToAwaitingConfirm(input: {
    draftId: string;
    nowIso: string;
  }): Promise<void>;

  rejectDraft(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<boolean>;

  // ---- Circuit breaker & chain budget ----

  hasRecentCircuitBreakerTrip(input: {
    ownerRef: string;
    sinceIso: string;
  }): Promise<boolean>;

  incrementBlockedCallsAndMaybeTrip(input: {
    chainId: string;
    nowIso: string;
    unexecutedStepsJson?: string;
    keepGrantForReporting: boolean;
  }): Promise<CircuitBreakerIncrementResult>;

  recordChainUsage(input: {
    chainId: string;
    tokensDelta?: number;
    toolCallsDelta?: number;
    stepsDelta?: number;
    nowIso: string;
  }): Promise<DelegationChainRecord | undefined>;

  /**
   * Atomically checks chain liveness (not tripped, active/reporting) and all
   * four budget caps + expiry under a row lock, and conditionally increments
   * `used_tool_calls` by 1 when allowed.
   */
  reserveToolCallBudget(input: {
    chainId: string;
    nowIso: string;
  }): Promise<ReserveToolCallBudgetResult>;

  // ---- Pending actions ----

  createPendingAction(
    input: CreatePendingActionInput,
  ): Promise<{ action: DelegationPendingActionRecord; created: boolean }>;

  getPendingAction(
    actionId: string,
  ): Promise<DelegationPendingActionRecord | undefined>;

  listPendingActions(input: {
    rootSessionId: string;
    ownerRef: string;
    status?: DelegationPendingActionStatus;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord[]>;

  claimPendingActionForExecution(input: {
    actionId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined>;

  completePendingAction(input: {
    actionId: string;
    resultStatus: 'ok' | 'error';
    resultSummaryJson?: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined>;

  rejectPendingAction(input: {
    actionId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined>;

  cancelPendingActionsForChain(input: {
    chainId: string;
    nowIso: string;
  }): Promise<number>;

  // ---- Chain listing, quota queue, dispatch & redispatch ----

  listChainsBySession?(rootSessionId: string): Promise<
    Array<{
      chain: DelegationChainRecord;
      delegations: DelegationRecord[];
      queuedAheadCount?: number;
    }>
  >;

  expireQueuedChains?(nowIso: string): Promise<
    Array<{
      chain: DelegationChainRecord;
      delegationIds: string[];
      clearedCredentials: ClearedDelegationCredential[];
    }>
  >;

  promoteQueuedChains?(input: {
    maxChainsPerUser: number;
    nowIso: string;
    ownerRef?: string;
  }): Promise<
    Array<{ chain: DelegationChainRecord; delegation: DelegationRecord }>
  >;

  attachChildSession?(
    delegationId: string,
    childSessionId: string,
  ): Promise<void>;

  /**
   * Moves a delegation from `active` to `reporting` and charges nothing itself.
   * Returns `true` only for the call that made the transition; every other
   * state (including an already `reporting` delegation) returns `false`, so
   * callers can charge plan steps exactly once.
   */
  markDelegationReporting?(input: {
    chainId: string;
    delegationId: string;
    nowIso: string;
  }): Promise<boolean>;

  /**
   * Atomically claims the dispatch of an `active` delegation by moving its
   * `next_dispatch_at` to `leaseUntilIso`, but only while the delegation is
   * due (`next_dispatch_at` unset or `<= nowIso`). Returns `true` for exactly
   * one concurrent caller; the claim expires on its own at `leaseUntilIso`.
   */
  claimChildDispatch?(input: {
    delegationId: string;
    nowIso: string;
    leaseUntilIso: string;
  }): Promise<boolean>;

  /** Releases a dispatch claim made by `claimChildDispatch` (no-op if it expired or was replaced). */
  releaseChildDispatch?(input: {
    delegationId: string;
    leaseUntilIso: string;
    nowIso: string;
  }): Promise<void>;

  markReportDispatched?(input: {
    delegationId: string;
    nowIso: string;
  }): Promise<void>;

  scheduleDispatchRetry?(input: {
    delegationId: string;
    nextDispatchAt: string;
    nowIso: string;
  }): Promise<void>;

  /**
   * Finds the waiting proactive-report chain for a task: still `active`, not
   * yet reporting. Returns `undefined` when there is none.
   */
  findProactiveChainByTask?(input: {
    rootSessionId: string;
    taskId: string;
  }): Promise<
    { chain: DelegationChainRecord; delegation: DelegationRecord } | undefined
  >;

  updateAsyncTaskBinding?(input: {
    chainId: string;
    binding: DelegationAsyncTaskBinding;
    nowIso: string;
  }): Promise<void>;

  listRunnableDelegations?(input: {
    nowIso: string;
    limit: number;
  }): Promise<DelegationRecord[]>;

  listPendingReports?(input: {
    nowIso: string;
    limit: number;
    rootSessionId?: string;
  }): Promise<DelegationRecord[]>;

  redispatchStep?(input: {
    chainId: string;
    reportingDelegationId: string;
    newDelegation: CreateDelegationInput;
    maxStepsPerChain: number;
    nowIso: string;
  }): Promise<
    | { ok: true; chain: DelegationChainRecord; delegation: DelegationRecord }
    | { ok: false; reason: string }
  >;

  /**
   * Appends a self-added step to the chain and charges it as one step against
   * the chain step limit (`reservedSteps` are plan steps not yet charged).
   */
  addDynamicStep?(input: {
    chainId: string;
    step: DelegationDynamicStep;
    reservedSteps: number;
    maxStepsPerChain: number;
    nowIso: string;
  }): Promise<
    { ok: true; chain: DelegationChainRecord } | { ok: false; reason: string }
  >;
}

/**
 * A step the subagent added to its own plan while running. A step that is
 * not linked to an open DoD is still recorded (and counted against the step
 * limit); the tool calls made for it are queued as pending actions.
 */
export type DelegationDynamicStep = {
  id: string;
  delegationId: string;
  title: string;
  toolId: string;
  /** Plan step (DoD) this step serves, when it is linked to one. */
  parentDodId?: string;
  linked: boolean;
  createdAt: string;
};

export type DelegationDraftStatus =
  | 'awaiting_confirm'
  | 'confirmed'
  | 'rejected'
  | 'expired';

export type DelegationDraftRecord = {
  id: string;
  rootSessionId: string;
  ownerRef: string;
  status: DelegationDraftStatus;
  origin: string;
  planJson: string;
  planHash: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export type CreateDelegationDraftInput = {
  id: string;
  rootSessionId: string;
  ownerRef: string;
  origin: string;
  planJson: string;
  planHash: string;
  expiresAt: string;
  createdAt: string;
};

export type DelegationPendingActionReason =
  | 'out_of_plan'
  | 'ask_not_direct_write'
  | 'unrelated_to_dod'
  | 'circuit_breaker_tripped';

export type DelegationPendingActionStatus =
  | 'pending'
  | 'executing'
  | 'executed'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export type DelegationPendingActionRecord = {
  id: string;
  chainId: string;
  delegationId: string;
  rootSessionId: string;
  sourceSessionId: string;
  sourceRunId: string;
  callId: string;
  ownerRef: string;
  toolId: string;
  inputJson: string;
  schemaHash: string;
  reason: DelegationPendingActionReason;
  status: DelegationPendingActionStatus;
  decidedBy?: string;
  decidedAt?: string;
  resultStatus?: 'ok' | 'error';
  resultSummaryJson?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export type CreatePendingActionInput = {
  id: string;
  chainId: string;
  delegationId: string;
  rootSessionId: string;
  sourceSessionId: string;
  sourceRunId: string;
  callId: string;
  ownerRef: string;
  toolId: string;
  inputJson: string;
  schemaHash: string;
  reason: DelegationPendingActionReason;
  expiresAt: string;
  createdAt: string;
};

export type CircuitBreakerIncrementResult = {
  found: boolean;
  blockedCallsCount: number;
  circuitBreakerLimit: number;
  tripped: boolean;
  alreadyTripped: boolean;
  delegationIds: string[];
  clearedCredentials: ClearedDelegationCredential[];
};

export type ReserveToolCallBudgetResult =
  | { allowed: true; chain: DelegationChainRecord }
  | {
      allowed: false;
      reason: 'not_found' | 'tripped' | 'inactive' | 'budget_exhausted';
      chain?: DelegationChainRecord;
    };
