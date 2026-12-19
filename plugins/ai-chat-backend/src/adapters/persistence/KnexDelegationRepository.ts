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

import type { Knex } from 'knex';
import {
  ACTIVE_DELEGATION_STATUSES,
  type CircuitBreakerIncrementResult,
  type ClearedDelegationCredential,
  type CreateChainInput,
  type DelegationAsyncTaskBinding,
  type DelegationDynamicStep,
  type CreateDelegationDraftInput,
  type CreateDelegationInput,
  type CreatePendingActionInput,
  type DelegationApprovalMode,
  type DelegationChainRecord,
  type DelegationDraftRecord,
  type DelegationDraftStatus,
  type DelegationLockHandle,
  type DelegationPendingActionReason,
  type DelegationPendingActionRecord,
  type DelegationPendingActionStatus,
  type DelegationRecord,
  type DelegationRepository,
  type DelegationStatus,
  type DelegationTerminalStatus,
  type DelegationUseCase,
  type ReserveToolCallBudgetResult,
} from '../../application/ports';
import { isPostgres } from './postgres';

const CHAINS_TABLE = 'delegation_chains';
const DELEGATIONS_TABLE = 'delegations';
const DRAFTS_TABLE = 'delegation_drafts';
const PENDING_ACTIONS_TABLE = 'delegation_pending_actions';

type DraftRow = {
  id: string;
  root_session_id: string;
  owner_ref: string;
  status: string;
  origin: string;
  plan_json: string;
  plan_hash: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

type PendingActionRow = {
  id: string;
  chain_id: string;
  delegation_id: string;
  root_session_id: string;
  source_session_id: string;
  source_run_id: string;
  call_id: string;
  owner_ref: string;
  tool_id: string;
  input_json: string;
  schema_hash: string;
  reason: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  result_status: string | null;
  result_summary_json: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

type ChainRow = {
  id: string;
  root_session_id: string;
  owner_ref: string;
  status: string;
  use_case: string;
  approval_mode: string;
  max_total_tokens: number;
  max_tool_calls: number;
  max_steps: number;
  max_wall_clock_seconds: number;
  used_total_tokens: number;
  used_tool_calls: number;
  used_steps: number;
  blocked_calls_count: number;
  circuit_breaker_limit: number;
  tripped_at: string | null;
  unexecuted_steps_json: string | null;
  expires_at: string;
  started_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  async_task_id?: string | null;
  async_task_binding_json?: string | null;
  dynamic_steps_json?: string | null;
  created_at: string;
  updated_at: string;
};

type DelegationRow = {
  id: string;
  chain_id: string;
  parent_delegation_id: string | null;
  root_session_id: string;
  child_session_id: string | null;
  owner_ref: string;
  depth: number;
  status: string;
  plan_json: string;
  plan_hash: string;
  exchange_client_id: string;
  keycloak_sid: string | null;
  encrypted_refresh_token: string | null;
  last_renewed_at: string | null;
  next_renew_at: string | null;
  report_pending: boolean | number;
  next_dispatch_at: string | null;
  dispatch_attempts: number;
  expires_at: string;
  ended_at: string | null;
  end_reason: string | null;
  created_at: string;
  updated_at: string;
};

function parseDynamicSteps(raw?: string | null): DelegationDynamicStep[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DelegationDynamicStep[]) : [];
  } catch {
    return [];
  }
}

function toChain(row: ChainRow): DelegationChainRecord {
  const asyncTask = parseAsyncTaskBinding(row.async_task_binding_json);
  const dynamicSteps = parseDynamicSteps(row.dynamic_steps_json);
  return {
    id: row.id,
    rootSessionId: row.root_session_id,
    ownerRef: row.owner_ref,
    status: row.status as DelegationStatus,
    useCase: row.use_case as DelegationUseCase,
    approvalMode: row.approval_mode as DelegationApprovalMode,
    maxTotalTokens: Number(row.max_total_tokens),
    maxToolCalls: Number(row.max_tool_calls),
    maxSteps: Number(row.max_steps),
    maxWallClockSeconds: Number(row.max_wall_clock_seconds),
    usedTotalTokens: Number(row.used_total_tokens),
    usedToolCalls: Number(row.used_tool_calls),
    usedSteps: Number(row.used_steps),
    blockedCallsCount: Number(row.blocked_calls_count),
    circuitBreakerLimit: Number(row.circuit_breaker_limit),
    ...(row.tripped_at !== null && { trippedAt: row.tripped_at }),
    ...(row.unexecuted_steps_json !== null && {
      unexecutedStepsJson: row.unexecuted_steps_json,
    }),
    expiresAt: row.expires_at,
    ...(row.started_at !== null && { startedAt: row.started_at }),
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
    ...(row.end_reason !== null && { endReason: row.end_reason }),
    ...(asyncTask && { asyncTask }),
    ...(dynamicSteps.length > 0 && { dynamicSteps }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseAsyncTaskBinding(
  json?: string | null,
): DelegationAsyncTaskBinding | undefined {
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as DelegationAsyncTaskBinding;
    return typeof parsed?.taskId === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function toDelegation(row: DelegationRow): DelegationRecord {
  return {
    id: row.id,
    chainId: row.chain_id,
    ...(row.parent_delegation_id !== null && {
      parentDelegationId: row.parent_delegation_id,
    }),
    rootSessionId: row.root_session_id,
    ...(row.child_session_id !== null && {
      childSessionId: row.child_session_id,
    }),
    ownerRef: row.owner_ref,
    depth: Number(row.depth),
    status: row.status as DelegationStatus,
    planJson: row.plan_json,
    planHash: row.plan_hash,
    exchangeClientId: row.exchange_client_id,
    ...(row.keycloak_sid !== null && { keycloakSid: row.keycloak_sid }),
    ...(row.encrypted_refresh_token !== null && {
      encryptedRefreshToken: row.encrypted_refresh_token,
    }),
    ...(row.last_renewed_at !== null && { lastRenewedAt: row.last_renewed_at }),
    ...(row.next_renew_at !== null && { nextRenewAt: row.next_renew_at }),
    reportPending: Boolean(row.report_pending),
    ...(row.next_dispatch_at !== null && {
      nextDispatchAt: row.next_dispatch_at,
    }),
    dispatchAttempts: Number(row.dispatch_attempts ?? 0),
    expiresAt: row.expires_at,
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
    ...(row.end_reason !== null && { endReason: row.end_reason }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toClearedCredentials(
  rows: DelegationRow[],
): ClearedDelegationCredential[] {
  const result: ClearedDelegationCredential[] = [];
  for (const row of rows) {
    if (row.encrypted_refresh_token) {
      result.push({
        delegationId: row.id,
        chainId: row.chain_id,
        rootSessionId: row.root_session_id,
        ownerRef: row.owner_ref,
        exchangeClientId: row.exchange_client_id,
        ...(row.keycloak_sid !== null && { keycloakSid: row.keycloak_sid }),
        encryptedRefreshToken: row.encrypted_refresh_token,
      });
    }
  }
  return result;
}

/** Knex-backed repository for `delegation_chains` and `delegations` (SQLite and PostgreSQL). */
export class KnexDelegationRepository implements DelegationRepository {
  constructor(private readonly db: Knex) {}

  async createChainWithRootDelegation(input: {
    chain: CreateChainInput;
    delegation: CreateDelegationInput;
    maxActiveSubagentChainsPerUser?: number;
  }): Promise<{
    chain: DelegationChainRecord;
    delegation: DelegationRecord;
    queuedAheadCount?: number;
  }> {
    return this.db.transaction(async trx => {
      let status = input.chain.status;
      let startedAt = input.chain.startedAt ?? null;
      let queuedAheadCount: number | undefined;

      if (
        input.chain.useCase === 'subagent' &&
        input.maxActiveSubagentChainsPerUser !== undefined
      ) {
        if (isPostgres(trx)) {
          await trx.raw('select pg_advisory_xact_lock(hashtext(?))', [
            `ai-chat:delegation-quota:${input.chain.ownerRef}`,
          ]);
        }
        const [{ count: activeRaw }] = await trx(CHAINS_TABLE)
          .where({ owner_ref: input.chain.ownerRef, use_case: 'subagent' })
          .whereIn('status', ['active', 'reporting'])
          .count<{ count: number | string }[]>({ count: '*' });
        const activeCount = Number(activeRaw);
        if (activeCount >= input.maxActiveSubagentChainsPerUser) {
          const [{ count: queuedRaw }] = await trx(CHAINS_TABLE)
            .where({
              owner_ref: input.chain.ownerRef,
              use_case: 'subagent',
              status: 'queued',
            })
            .count<{ count: number | string }[]>({ count: '*' });
          status = 'queued';
          startedAt = null;
          queuedAheadCount = activeCount + Number(queuedRaw);
        } else if (status === 'active' && startedAt === null) {
          startedAt = input.chain.createdAt;
        }
      }

      // Optional columns come from later migrations; leave them out unless
      // they carry a value so older schemas keep working.
      const chainRow: ChainRow = {
        id: input.chain.id,
        root_session_id: input.chain.rootSessionId,
        owner_ref: input.chain.ownerRef,
        status,
        use_case: input.chain.useCase,
        approval_mode: input.chain.approvalMode,
        max_total_tokens: input.chain.maxTotalTokens,
        max_tool_calls: input.chain.maxToolCalls,
        max_steps: input.chain.maxSteps,
        max_wall_clock_seconds: input.chain.maxWallClockSeconds,
        used_total_tokens: 0,
        used_tool_calls: 0,
        used_steps: 0,
        blocked_calls_count: 0,
        circuit_breaker_limit: input.chain.circuitBreakerLimit,
        tripped_at: null,
        unexecuted_steps_json: null,
        expires_at: input.chain.expiresAt,
        started_at: startedAt,
        ended_at: null,
        end_reason: null,
        ...(input.chain.asyncTask && {
          async_task_id: input.chain.asyncTask.taskId,
          async_task_binding_json: JSON.stringify(input.chain.asyncTask),
        }),
        created_at: input.chain.createdAt,
        updated_at: input.chain.createdAt,
      };
      await trx(CHAINS_TABLE).insert(chainRow);

      const delegationRow = buildDelegationInsert({
        ...input.delegation,
        status,
      });
      await trx<DelegationRow>(DELEGATIONS_TABLE).insert(delegationRow);

      return {
        chain: toChain(chainRow),
        delegation: toDelegation(delegationRow),
        ...(queuedAheadCount !== undefined && { queuedAheadCount }),
      };
    });
  }

  async createChildDelegation(
    input: CreateDelegationInput,
  ): Promise<DelegationRecord> {
    const row = buildDelegationInsert(input);
    await this.db<DelegationRow>(DELEGATIONS_TABLE).insert(row);
    return toDelegation(row);
  }

  async getChain(chainId: string): Promise<DelegationChainRecord | undefined> {
    const row = await this.db<ChainRow>(CHAINS_TABLE)
      .where('id', chainId)
      .first();
    return row ? toChain(row) : undefined;
  }

  async getDelegation(
    delegationId: string,
  ): Promise<DelegationRecord | undefined> {
    const row = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where('id', delegationId)
      .first();
    return row ? toDelegation(row) : undefined;
  }

  async listDelegationsByChain(chainId: string): Promise<DelegationRecord[]> {
    const rows = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where('chain_id', chainId)
      .orderBy('depth', 'asc')
      .orderBy('created_at', 'asc');
    return rows.map(toDelegation);
  }

  async listDueForRenewal(input: {
    now: string;
    limit: number;
    after?: { nextRenewAt: string; id: string };
    excludeClientIds?: readonly string[];
  }): Promise<DelegationRecord[]> {
    const query = this.db<DelegationRow>(DELEGATIONS_TABLE)
      .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
      .whereNotNull('encrypted_refresh_token')
      .whereNotNull('next_renew_at')
      .andWhere('next_renew_at', '<=', input.now);
    if (input.excludeClientIds && input.excludeClientIds.length > 0) {
      query.whereNotIn('exchange_client_id', [...input.excludeClientIds]);
    }
    if (input.after) {
      const { nextRenewAt, id } = input.after;
      query.andWhere(qb => {
        qb.where('next_renew_at', '>', nextRenewAt).orWhere(inner => {
          inner
            .where('next_renew_at', '=', nextRenewAt)
            .andWhere('id', '>', id);
        });
      });
    }
    const rows = await query
      .orderBy('next_renew_at', 'asc')
      .orderBy('id', 'asc')
      .limit(input.limit);
    return rows.map(toDelegation);
  }

  async withLockedDelegation<T>(
    delegationId: string,
    fn: (handle: DelegationLockHandle) => Promise<T>,
  ): Promise<T | undefined> {
    return this.db.transaction(async trx => {
      const query = trx<DelegationRow>(DELEGATIONS_TABLE).where(
        'id',
        delegationId,
      );
      if (isPostgres(trx)) {
        query.forUpdate();
      }
      const row = await query.first();
      if (!row) {
        return undefined;
      }
      const handle: DelegationLockHandle = {
        delegation: toDelegation(row),
        updateRenewed: async update => {
          await trx<DelegationRow>(DELEGATIONS_TABLE)
            .where('id', delegationId)
            .update({
              encrypted_refresh_token: update.encryptedRefreshToken,
              ...(update.keycloakSid !== undefined
                ? { keycloak_sid: update.keycloakSid }
                : {}),
              last_renewed_at: update.lastRenewedAt,
              next_renew_at: update.nextRenewAt,
              updated_at: update.updatedAt,
            });
          const refreshed = await trx<DelegationRow>(DELEGATIONS_TABLE)
            .where('id', delegationId)
            .first();
          if (!refreshed) {
            throw new Error(
              `Delegation ${delegationId} disappeared during renewal`,
            );
          }
          return toDelegation(refreshed);
        },
        invalidateChain: async input => {
          const res = await invalidateChainInTrx(trx, {
            chainId: row.chain_id,
            status: input.status,
            endReason: input.endReason,
            endedAt: input.endedAt,
          });
          return {
            clearedCredentials: res.clearedCredentials,
            delegationIds: res.delegationIds,
          };
        },
      };
      return fn(handle);
    });
  }

  async isActiveGrant(delegationId: string, nowIso: string): Promise<boolean> {
    const row = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .select('status', 'encrypted_refresh_token', 'expires_at')
      .where('id', delegationId)
      .first();
    if (!row) return false;
    if (
      !ACTIVE_DELEGATION_STATUSES.includes(row.status as DelegationStatus) ||
      !row.encrypted_refresh_token
    ) {
      return false;
    }
    return row.expires_at > nowIso;
  }

  async invalidateChain(input: {
    chainId: string;
    status: DelegationTerminalStatus;
    endReason: string;
    endedAt: string;
  }): Promise<{
    chain?: DelegationChainRecord;
    alreadyTerminal: boolean;
    delegationIds: string[];
    clearedCredentials: ClearedDelegationCredential[];
  }> {
    return this.db.transaction(trx => invalidateChainInTrx(trx, input));
  }

  async revokeDelegationTree(input: {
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
  }> {
    return this.db.transaction(async trx => {
      const targetQuery = trx<DelegationRow>(DELEGATIONS_TABLE).where(
        'id',
        input.delegationId,
      );
      if (isPostgres(trx)) {
        targetQuery.forUpdate();
      }
      const target = await targetQuery.first();
      if (!target) {
        return { revokedIds: [], clearedCredentials: [] };
      }

      const chainRowsQuery = trx<DelegationRow>(DELEGATIONS_TABLE).where(
        'chain_id',
        target.chain_id,
      );
      if (isPostgres(trx)) {
        chainRowsQuery.forUpdate();
      }
      const chainRows = await chainRowsQuery;

      const byParent = new Map<string, DelegationRow[]>();
      for (const row of chainRows) {
        if (row.parent_delegation_id) {
          const list = byParent.get(row.parent_delegation_id) ?? [];
          list.push(row);
          byParent.set(row.parent_delegation_id, list);
        }
      }

      const subtree: DelegationRow[] = [];
      const visited = new Set<string>();
      const queue: DelegationRow[] = [target];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current.id)) continue;
        visited.add(current.id);
        subtree.push(current);
        for (const child of byParent.get(current.id) ?? []) {
          if (!visited.has(child.id)) {
            queue.push(child);
          }
        }
      }

      const activeSubtree = subtree.filter(r =>
        ACTIVE_DELEGATION_STATUSES.includes(r.status as DelegationStatus),
      );
      const revokedIds = activeSubtree.map(r => r.id);
      const clearedCredentials = toClearedCredentials(activeSubtree);

      if (revokedIds.length > 0) {
        await trx<DelegationRow>(DELEGATIONS_TABLE)
          .whereIn('id', revokedIds)
          .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
          .update({
            status: input.status,
            encrypted_refresh_token: null,
            next_renew_at: null,
            report_pending: false,
            ended_at: input.endedAt,
            end_reason: input.endReason,
            updated_at: input.endedAt,
          });
      }

      if (
        revokedIds.length > 0 &&
        (input.status === 'cancelled' || input.status === 'expired')
      ) {
        await trx(PENDING_ACTIONS_TABLE)
          .whereIn('delegation_id', revokedIds)
          .where('status', 'pending')
          .update({
            status: input.status,
            updated_at: input.endedAt,
          });
      }

      // If the root delegation itself was revoked while active, transition the chain too.
      if (target.parent_delegation_id === null) {
        await trx<ChainRow>(CHAINS_TABLE)
          .where('id', target.chain_id)
          .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
          .update({
            status: input.status,
            ended_at: input.endedAt,
            end_reason: input.endReason,
            updated_at: input.endedAt,
          });
      }

      return {
        chainId: target.chain_id,
        rootSessionId: target.root_session_id,
        ownerRef: target.owner_ref,
        revokedIds,
        clearedCredentials,
      };
    });
  }

  async countOtherActiveForClient(input: {
    ownerRef: string;
    keycloakSid?: string;
    exchangeClientId: string;
    excludeDelegationIds?: readonly string[];
  }): Promise<number> {
    const query = this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where('owner_ref', input.ownerRef)
      .andWhere('exchange_client_id', input.exchangeClientId)
      .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
      .whereNotNull('encrypted_refresh_token');
    if (input.keycloakSid) {
      query.andWhere('keycloak_sid', input.keycloakSid);
    }
    if (input.excludeDelegationIds && input.excludeDelegationIds.length > 0) {
      query.whereNotIn('id', [...input.excludeDelegationIds]);
    }
    const row = await query
      .count<{ count: string | number }>({ count: '*' })
      .first();
    return Number(row?.count ?? 0);
  }

  // ---- Drafts (pre-confirmation) ----

  async createDraft(
    input: CreateDelegationDraftInput,
  ): Promise<DelegationDraftRecord> {
    const row: DraftRow = {
      id: input.id,
      root_session_id: input.rootSessionId,
      owner_ref: input.ownerRef,
      status: 'awaiting_confirm',
      origin: input.origin,
      plan_json: input.planJson,
      plan_hash: input.planHash,
      expires_at: input.expiresAt,
      created_at: input.createdAt,
      updated_at: input.createdAt,
    };
    await this.db<DraftRow>(DRAFTS_TABLE).insert(row);
    return toDraft(row);
  }

  async getDraft(draftId: string): Promise<DelegationDraftRecord | undefined> {
    const row = await this.db<DraftRow>(DRAFTS_TABLE)
      .where('id', draftId)
      .first();
    return row ? toDraft(row) : undefined;
  }

  async listAwaitingDrafts(input: {
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord[]> {
    await this.db<DraftRow>(DRAFTS_TABLE)
      .where({
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'awaiting_confirm',
      })
      .andWhere('expires_at', '<=', input.nowIso)
      .update({
        status: 'expired',
        updated_at: input.nowIso,
      });

    const rows = await this.db<DraftRow>(DRAFTS_TABLE)
      .where({
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'awaiting_confirm',
      })
      .andWhere('expires_at', '>', input.nowIso)
      .orderBy('created_at', 'asc');
    return rows.map(toDraft);
  }

  async claimDraftForConfirmation(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord | undefined> {
    const updated = await this.db<DraftRow>(DRAFTS_TABLE)
      .where({
        id: input.draftId,
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'awaiting_confirm',
      })
      .andWhere('expires_at', '>', input.nowIso)
      .update({
        status: 'confirmed',
        updated_at: input.nowIso,
      });
    if (updated === 0) {
      return undefined;
    }
    return this.getDraft(input.draftId);
  }

  async revertDraftToAwaitingConfirm(input: {
    draftId: string;
    nowIso: string;
  }): Promise<void> {
    await this.db<DraftRow>(DRAFTS_TABLE)
      .where({ id: input.draftId, status: 'confirmed' })
      .update({
        status: 'awaiting_confirm',
        updated_at: input.nowIso,
      });
  }

  async rejectDraft(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<boolean> {
    const updated = await this.db<DraftRow>(DRAFTS_TABLE)
      .where({
        id: input.draftId,
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'awaiting_confirm',
      })
      .andWhere('expires_at', '>', input.nowIso)
      .update({
        status: 'rejected',
        updated_at: input.nowIso,
      });
    return updated > 0;
  }

  // ---- Circuit breaker & chain budget ----

  async hasRecentCircuitBreakerTrip(input: {
    ownerRef: string;
    sinceIso: string;
  }): Promise<boolean> {
    const row = await this.db<ChainRow>(CHAINS_TABLE)
      .where('owner_ref', input.ownerRef)
      .whereNotNull('tripped_at')
      .andWhere('tripped_at', '>=', input.sinceIso)
      .first('id');
    return Boolean(row);
  }

  async incrementBlockedCallsAndMaybeTrip(input: {
    chainId: string;
    nowIso: string;
    unexecutedStepsJson?: string;
    keepGrantForReporting: boolean;
  }): Promise<CircuitBreakerIncrementResult> {
    return this.db.transaction(async trx => {
      const chainQuery = trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId);
      if (isPostgres(trx)) {
        chainQuery.forUpdate();
      }
      const chainRow = await chainQuery.first();
      if (!chainRow) {
        return {
          found: false,
          blockedCallsCount: 0,
          circuitBreakerLimit: 0,
          tripped: false,
          alreadyTripped: false,
          delegationIds: [],
          clearedCredentials: [],
        };
      }

      const alreadyTripped = Boolean(chainRow.tripped_at);
      const nextCount = Number(chainRow.blocked_calls_count) + 1;
      const limit = Number(chainRow.circuit_breaker_limit);
      const shouldTrip = nextCount >= limit;

      if (!shouldTrip) {
        await trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId).update({
          blocked_calls_count: nextCount,
          updated_at: input.nowIso,
        });
        return {
          found: true,
          blockedCallsCount: nextCount,
          circuitBreakerLimit: limit,
          tripped: false,
          alreadyTripped,
          delegationIds: [],
          clearedCredentials: [],
        };
      }

      const delegationsQuery = trx<DelegationRow>(DELEGATIONS_TABLE).where(
        'chain_id',
        input.chainId,
      );
      if (isPostgres(trx)) {
        delegationsQuery.forUpdate();
      }
      const delegationRows = await delegationsQuery;
      const activeRows = delegationRows.filter(r =>
        ACTIVE_DELEGATION_STATUSES.includes(r.status as DelegationStatus),
      );

      const unexecutedJson =
        input.unexecutedStepsJson ?? chainRow.unexecuted_steps_json ?? null;
      const trippedAt = chainRow.tripped_at ?? input.nowIso;

      if (input.keepGrantForReporting) {
        // Keep the root delegation (no parent) in `reporting` so background
        // renewal stays alive while waiting for the main-session lease to write
        // the tool-less stop explanation; immediately terminate & clear all
        // child delegations (those with a parent).
        const childActive = activeRows.filter(
          r => r.parent_delegation_id !== null,
        );
        const childIds = childActive.map(r => r.id);
        const childCleared = toClearedCredentials(childActive);

        if (childIds.length > 0) {
          await trx<DelegationRow>(DELEGATIONS_TABLE)
            .whereIn('id', childIds)
            .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
            .update({
              status: 'tripped',
              encrypted_refresh_token: null,
              next_renew_at: null,
              report_pending: false,
              ended_at: input.nowIso,
              end_reason: 'circuit_breaker_tripped',
              updated_at: input.nowIso,
            });
        }

        const rootActive = activeRows.filter(
          r => r.parent_delegation_id === null,
        );
        if (rootActive.length > 0) {
          await trx<DelegationRow>(DELEGATIONS_TABLE)
            .whereIn(
              'id',
              rootActive.map(r => r.id),
            )
            .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
            .update({
              status: 'reporting',
              report_pending: true,
              end_reason: 'circuit_breaker_tripped',
              updated_at: input.nowIso,
            });
        }

        await trx<ChainRow>(CHAINS_TABLE)
          .where('id', input.chainId)
          .update({
            blocked_calls_count: nextCount,
            tripped_at: trippedAt,
            unexecuted_steps_json: unexecutedJson,
            end_reason: 'circuit_breaker_tripped',
            ...(ACTIVE_DELEGATION_STATUSES.includes(
              chainRow.status as DelegationStatus,
            )
              ? { status: 'reporting' }
              : {}),
            updated_at: input.nowIso,
          });

        return {
          found: true,
          blockedCallsCount: nextCount,
          circuitBreakerLimit: limit,
          tripped: true,
          alreadyTripped,
          delegationIds: activeRows.map(r => r.id),
          clearedCredentials: childCleared,
        };
      }

      // Grant expired/unavailable or no report needed: transition immediately
      // to terminal `tripped` and clear all encrypted refresh tokens.
      const activeIds = activeRows.map(r => r.id);
      const clearedCredentials = toClearedCredentials(activeRows);

      if (activeIds.length > 0) {
        await trx<DelegationRow>(DELEGATIONS_TABLE)
          .whereIn('id', activeIds)
          .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
          .update({
            status: 'tripped',
            encrypted_refresh_token: null,
            next_renew_at: null,
            report_pending: false,
            ended_at: input.nowIso,
            end_reason: 'circuit_breaker_tripped',
            updated_at: input.nowIso,
          });
      }

      await trx<ChainRow>(CHAINS_TABLE)
        .where('id', input.chainId)
        .update({
          blocked_calls_count: nextCount,
          tripped_at: trippedAt,
          unexecuted_steps_json: unexecutedJson,
          end_reason: 'circuit_breaker_tripped',
          ...(ACTIVE_DELEGATION_STATUSES.includes(
            chainRow.status as DelegationStatus,
          )
            ? { status: 'tripped', ended_at: input.nowIso }
            : {}),
          updated_at: input.nowIso,
        });

      return {
        found: true,
        blockedCallsCount: nextCount,
        circuitBreakerLimit: limit,
        tripped: true,
        alreadyTripped,
        delegationIds: activeIds,
        clearedCredentials,
      };
    });
  }

  async recordChainUsage(input: {
    chainId: string;
    tokensDelta?: number;
    toolCallsDelta?: number;
    stepsDelta?: number;
    nowIso: string;
  }): Promise<DelegationChainRecord | undefined> {
    return this.db.transaction(async trx => {
      const query = trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId);
      if (isPostgres(trx)) {
        query.forUpdate();
      }
      const row = await query.first();
      if (!row) return undefined;

      const updated: ChainRow = {
        ...row,
        used_total_tokens:
          Number(row.used_total_tokens) + (input.tokensDelta ?? 0),
        used_tool_calls:
          Number(row.used_tool_calls) + (input.toolCallsDelta ?? 0),
        used_steps: Number(row.used_steps) + (input.stepsDelta ?? 0),
        updated_at: input.nowIso,
      };
      await trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId).update({
        used_total_tokens: updated.used_total_tokens,
        used_tool_calls: updated.used_tool_calls,
        used_steps: updated.used_steps,
        updated_at: updated.updated_at,
      });
      return toChain(updated);
    });
  }

  async reserveToolCallBudget(input: {
    chainId: string;
    nowIso: string;
  }): Promise<ReserveToolCallBudgetResult> {
    const nowMs = Date.parse(input.nowIso);
    return this.db.transaction(async trx => {
      const query = trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId);
      if (isPostgres(trx)) {
        query.forUpdate();
      }
      const row = await query.first();
      if (!row) {
        return { allowed: false, reason: 'not_found' };
      }
      const chain = toChain(row);
      if (row.tripped_at !== null) {
        return { allowed: false, reason: 'tripped', chain };
      }
      if (row.status !== 'active' && row.status !== 'reporting') {
        return { allowed: false, reason: 'inactive', chain };
      }
      const wallClockExceeded =
        row.started_at !== null &&
        (nowMs - Date.parse(row.started_at)) / 1000 >=
          Number(row.max_wall_clock_seconds);
      if (
        Number(row.used_total_tokens) >= Number(row.max_total_tokens) ||
        Number(row.used_tool_calls) >= Number(row.max_tool_calls) ||
        Date.parse(row.expires_at) <= nowMs ||
        wallClockExceeded
      ) {
        return { allowed: false, reason: 'budget_exhausted', chain };
      }

      const updatedCount = await trx<ChainRow>(CHAINS_TABLE)
        .where('id', input.chainId)
        .whereNull('tripped_at')
        .whereIn('status', ['active', 'reporting'])
        .andWhere('used_tool_calls', '<', Number(row.max_tool_calls))
        .andWhere('used_total_tokens', '<', Number(row.max_total_tokens))
        .andWhere('expires_at', '>', input.nowIso)
        .update({
          used_tool_calls: Number(row.used_tool_calls) + 1,
          updated_at: input.nowIso,
        });
      if (updatedCount === 0) {
        const latest = await trx<ChainRow>(CHAINS_TABLE)
          .where('id', input.chainId)
          .first();
        if (!latest) {
          return { allowed: false, reason: 'not_found' };
        }
        const latestChain = toChain(latest);
        if (latest.tripped_at !== null) {
          return { allowed: false, reason: 'tripped', chain: latestChain };
        }
        if (latest.status !== 'active' && latest.status !== 'reporting') {
          return { allowed: false, reason: 'inactive', chain: latestChain };
        }
        return {
          allowed: false,
          reason: 'budget_exhausted',
          chain: latestChain,
        };
      }

      return {
        allowed: true,
        chain: {
          ...chain,
          usedToolCalls: chain.usedToolCalls + 1,
          updatedAt: input.nowIso,
        },
      };
    });
  }

  // ---- Pending actions ----

  async createPendingAction(
    input: CreatePendingActionInput,
  ): Promise<{ action: DelegationPendingActionRecord; created: boolean }> {
    const existing = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        delegation_id: input.delegationId,
        call_id: input.callId,
      })
      .first();
    if (existing) {
      return { action: toPendingAction(existing), created: false };
    }

    const row: PendingActionRow = {
      id: input.id,
      chain_id: input.chainId,
      delegation_id: input.delegationId,
      root_session_id: input.rootSessionId,
      source_session_id: input.sourceSessionId,
      source_run_id: input.sourceRunId,
      call_id: input.callId,
      owner_ref: input.ownerRef,
      tool_id: input.toolId,
      input_json: input.inputJson,
      schema_hash: input.schemaHash,
      reason: input.reason,
      status: 'pending',
      decided_by: null,
      decided_at: null,
      result_status: null,
      result_summary_json: null,
      expires_at: input.expiresAt,
      created_at: input.createdAt,
      updated_at: input.createdAt,
    };

    await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .insert(row)
      .onConflict(['delegation_id', 'call_id'])
      .ignore();

    const stored = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        delegation_id: input.delegationId,
        call_id: input.callId,
      })
      .first();
    if (!stored) {
      throw new Error('Failed to store delegation pending action');
    }
    return {
      action: toPendingAction(stored),
      created: stored.id === input.id,
    };
  }

  async getPendingAction(
    actionId: string,
  ): Promise<DelegationPendingActionRecord | undefined> {
    const row = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where('id', actionId)
      .first();
    return row ? toPendingAction(row) : undefined;
  }

  async listPendingActions(input: {
    rootSessionId: string;
    ownerRef: string;
    status?: DelegationPendingActionStatus;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord[]> {
    await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'pending',
      })
      .andWhere('expires_at', '<=', input.nowIso)
      .update({
        status: 'expired',
        updated_at: input.nowIso,
      });

    const query = this.db<PendingActionRow>(PENDING_ACTIONS_TABLE).where({
      root_session_id: input.rootSessionId,
      owner_ref: input.ownerRef,
    });
    if (input.status) {
      query.andWhere('status', input.status);
    }
    const rows = await query.orderBy('created_at', 'asc').orderBy('id', 'asc');
    return rows.map(toPendingAction);
  }

  async claimPendingActionForExecution(input: {
    actionId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined> {
    const updated = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        id: input.actionId,
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'pending',
      })
      .andWhere('expires_at', '>', input.nowIso)
      .update({
        status: 'executing',
        decided_by: input.ownerRef,
        decided_at: input.nowIso,
        updated_at: input.nowIso,
      });
    if (updated === 0) {
      return undefined;
    }
    return this.getPendingAction(input.actionId);
  }

  async completePendingAction(input: {
    actionId: string;
    resultStatus: 'ok' | 'error';
    resultSummaryJson?: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined> {
    const updated = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({ id: input.actionId, status: 'executing' })
      .update({
        status: 'executed',
        result_status: input.resultStatus,
        result_summary_json: input.resultSummaryJson ?? null,
        updated_at: input.nowIso,
      });
    if (updated === 0) {
      return undefined;
    }
    return this.getPendingAction(input.actionId);
  }

  async rejectPendingAction(input: {
    actionId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationPendingActionRecord | undefined> {
    const updated = await this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        id: input.actionId,
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'pending',
      })
      .andWhere('expires_at', '>', input.nowIso)
      .update({
        status: 'rejected',
        decided_by: input.ownerRef,
        decided_at: input.nowIso,
        updated_at: input.nowIso,
      });
    if (updated === 0) {
      return undefined;
    }
    return this.getPendingAction(input.actionId);
  }

  async cancelPendingActionsForChain(input: {
    chainId: string;
    nowIso: string;
  }): Promise<number> {
    return this.db<PendingActionRow>(PENDING_ACTIONS_TABLE)
      .where({
        chain_id: input.chainId,
        status: 'pending',
      })
      .update({
        status: 'cancelled',
        updated_at: input.nowIso,
      });
  }

  async listChainsBySession(rootSessionId: string): Promise<
    Array<{
      chain: DelegationChainRecord;
      delegations: DelegationRecord[];
      queuedAheadCount?: number;
    }>
  > {
    const chainRows = await this.db<ChainRow>(CHAINS_TABLE)
      .where('root_session_id', rootSessionId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc');
    if (chainRows.length === 0) return [];

    const chainIds = chainRows.map(r => r.id);
    const delRows = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .whereIn('chain_id', chainIds)
      .orderBy('depth', 'asc')
      .orderBy('created_at', 'asc');
    const byChain = new Map<string, DelegationRecord[]>();
    for (const row of delRows) {
      const list = byChain.get(row.chain_id) ?? [];
      list.push(toDelegation(row));
      byChain.set(row.chain_id, list);
    }

    const results: Array<{
      chain: DelegationChainRecord;
      delegations: DelegationRecord[];
      queuedAheadCount?: number;
    }> = [];
    for (const row of chainRows) {
      const chain = toChain(row);
      let queuedAheadCount: number | undefined;
      if (chain.status === 'queued' && chain.useCase === 'subagent') {
        const [{ count: activeRaw }] = await this.db(CHAINS_TABLE)
          .where({ owner_ref: chain.ownerRef, use_case: 'subagent' })
          .whereIn('status', ['active', 'reporting'])
          .count<{ count: number | string }[]>({ count: '*' });
        const [{ count: earlierRaw }] = await this.db(CHAINS_TABLE)
          .where({
            owner_ref: chain.ownerRef,
            use_case: 'subagent',
            status: 'queued',
          })
          .andWhere(qb => {
            qb.where('created_at', '<', chain.createdAt).orWhere(inner => {
              inner
                .where('created_at', '=', chain.createdAt)
                .andWhere('id', '<', chain.id);
            });
          })
          .count<{ count: number | string }[]>({ count: '*' });
        queuedAheadCount = Number(activeRaw) + Number(earlierRaw);
      }
      results.push({
        chain,
        delegations: byChain.get(chain.id) ?? [],
        ...(queuedAheadCount !== undefined && { queuedAheadCount }),
      });
    }
    return results;
  }

  async expireQueuedChains(nowIso: string): Promise<
    Array<{
      chain: DelegationChainRecord;
      delegationIds: string[];
      clearedCredentials: ClearedDelegationCredential[];
    }>
  > {
    const expiredRows = await this.db<ChainRow>(CHAINS_TABLE)
      .where({ status: 'queued' })
      .andWhere('expires_at', '<=', nowIso)
      .orderBy('created_at', 'asc')
      .select('id');
    const expired: Array<{
      chain: DelegationChainRecord;
      delegationIds: string[];
      clearedCredentials: ClearedDelegationCredential[];
    }> = [];
    for (const row of expiredRows) {
      const res = await this.db.transaction(async trx => {
        const current = await trx<ChainRow>(CHAINS_TABLE)
          .where({ id: row.id, status: 'queued' })
          .andWhere('expires_at', '<=', nowIso)
          .first();
        if (!current) return undefined;
        return invalidateChainInTrx(trx, {
          chainId: row.id,
          status: 'expired',
          endReason: 'queued_expired',
          endedAt: nowIso,
        });
      });
      if (res && !res.alreadyTerminal && res.chain) {
        expired.push({
          chain: res.chain,
          delegationIds: res.delegationIds,
          clearedCredentials: res.clearedCredentials,
        });
      }
    }
    return expired;
  }

  async promoteQueuedChains(input: {
    maxChainsPerUser: number;
    nowIso: string;
    ownerRef?: string;
  }): Promise<
    Array<{ chain: DelegationChainRecord; delegation: DelegationRecord }>
  > {
    const ownersQuery = this.db<ChainRow>(CHAINS_TABLE)
      .distinct('owner_ref')
      .where({ status: 'queued', use_case: 'subagent' });
    if (input.ownerRef) {
      ownersQuery.andWhere('owner_ref', input.ownerRef);
    }
    const owners = await ownersQuery;
    const promoted: Array<{
      chain: DelegationChainRecord;
      delegation: DelegationRecord;
    }> = [];

    for (const { owner_ref: ownerRef } of owners) {
      const ownerPromoted = await this.db.transaction(async trx => {
        if (isPostgres(trx)) {
          await trx.raw('select pg_advisory_xact_lock(hashtext(?))', [
            `ai-chat:delegation-quota:${ownerRef}`,
          ]);
        }
        const [{ count: activeRaw }] = await trx(CHAINS_TABLE)
          .where({ owner_ref: ownerRef, use_case: 'subagent' })
          .whereIn('status', ['active', 'reporting'])
          .count<{ count: number | string }[]>({ count: '*' });
        const availableSlots = Math.max(
          0,
          input.maxChainsPerUser - Number(activeRaw),
        );
        if (availableSlots <= 0) return [];

        const candidates = await trx<ChainRow>(CHAINS_TABLE)
          .where({
            owner_ref: ownerRef,
            use_case: 'subagent',
            status: 'queued',
          })
          .andWhere('expires_at', '>', input.nowIso)
          .orderBy('created_at', 'asc')
          .orderBy('id', 'asc')
          .limit(availableSlots);

        const list: Array<{
          chain: DelegationChainRecord;
          delegation: DelegationRecord;
        }> = [];
        for (const candidate of candidates) {
          const updatedChains = await trx<ChainRow>(CHAINS_TABLE)
            .where({ id: candidate.id, status: 'queued' })
            .update({
              status: 'active',
              started_at: input.nowIso,
              updated_at: input.nowIso,
            });
          if (updatedChains === 0) continue;
          await trx<DelegationRow>(DELEGATIONS_TABLE)
            .where({ chain_id: candidate.id, status: 'queued' })
            .update({
              status: 'active',
              next_dispatch_at: input.nowIso,
              updated_at: input.nowIso,
            });
          const refreshedChain = await trx<ChainRow>(CHAINS_TABLE)
            .where({ id: candidate.id })
            .first();
          const rootDelegation = await trx<DelegationRow>(DELEGATIONS_TABLE)
            .where({ chain_id: candidate.id })
            .whereNull('parent_delegation_id')
            .first();
          if (refreshedChain && rootDelegation) {
            list.push({
              chain: toChain(refreshedChain),
              delegation: toDelegation(rootDelegation),
            });
          }
        }
        return list;
      });
      promoted.push(...ownerPromoted);
    }
    return promoted;
  }

  async attachChildSession(
    delegationId: string,
    childSessionId: string,
  ): Promise<void> {
    await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ id: delegationId })
      .whereNull('child_session_id')
      .update({
        child_session_id: childSessionId,
      });
  }

  async markDelegationReporting(input: {
    chainId: string;
    delegationId: string;
    nowIso: string;
  }): Promise<boolean> {
    return this.db.transaction(async trx => {
      const chainQuery = trx<ChainRow>(CHAINS_TABLE).where({
        id: input.chainId,
      });
      if (isPostgres(trx)) chainQuery.forUpdate();
      const chain = await chainQuery.first();
      if (
        !chain ||
        (chain.status !== 'active' && chain.status !== 'reporting')
      ) {
        return false;
      }
      const delUpdated = await trx<DelegationRow>(DELEGATIONS_TABLE)
        .where({ id: input.delegationId, status: 'active' })
        .update({
          status: 'reporting',
          report_pending: true,
          next_dispatch_at: input.nowIso,
          updated_at: input.nowIso,
        });
      if (delUpdated === 0) return false;
      await trx<ChainRow>(CHAINS_TABLE)
        .where({ id: input.chainId })
        .whereIn('status', ['active', 'reporting'])
        .update({
          status: 'reporting',
          updated_at: input.nowIso,
        });
      if (chain.use_case === 'proactive_report' && chain.started_at === null) {
        // The report's wall-clock budget counts from here, not from dispatch.
        await trx<ChainRow>(CHAINS_TABLE)
          .where({ id: input.chainId })
          .whereNull('started_at')
          .update({ started_at: input.nowIso });
      }
      return true;
    });
  }

  async claimChildDispatch(input: {
    delegationId: string;
    nowIso: string;
    leaseUntilIso: string;
  }): Promise<boolean> {
    const updated = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ id: input.delegationId, status: 'active' })
      .andWhere(qb => {
        qb.whereNull('next_dispatch_at').orWhere(
          'next_dispatch_at',
          '<=',
          input.nowIso,
        );
      })
      .update({
        next_dispatch_at: input.leaseUntilIso,
        updated_at: input.nowIso,
      });
    return updated === 1;
  }

  async releaseChildDispatch(input: {
    delegationId: string;
    leaseUntilIso: string;
    nowIso: string;
  }): Promise<void> {
    await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({
        id: input.delegationId,
        status: 'active',
        next_dispatch_at: input.leaseUntilIso,
      })
      .update({ next_dispatch_at: null, updated_at: input.nowIso });
  }

  async markReportDispatched(input: {
    delegationId: string;
    nowIso: string;
  }): Promise<void> {
    await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ id: input.delegationId })
      .update({
        report_pending: false,
        updated_at: input.nowIso,
      });
  }

  async scheduleDispatchRetry(input: {
    delegationId: string;
    nextDispatchAt: string;
    nowIso: string;
  }): Promise<void> {
    await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ id: input.delegationId })
      .whereIn('status', ['active', 'reporting'])
      .update({
        next_dispatch_at: input.nextDispatchAt,
        dispatch_attempts: this.db.raw('dispatch_attempts + 1'),
        updated_at: input.nowIso,
      });
  }

  async findProactiveChainByTask(input: {
    rootSessionId: string;
    taskId: string;
  }): Promise<
    { chain: DelegationChainRecord; delegation: DelegationRecord } | undefined
  > {
    const chainRow = await this.db<ChainRow>(CHAINS_TABLE)
      .where({
        root_session_id: input.rootSessionId,
        async_task_id: input.taskId,
        use_case: 'proactive_report',
        status: 'active',
      })
      .orderBy('created_at', 'desc')
      .first();
    if (!chainRow) return undefined;
    const delegationRow = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ chain_id: chainRow.id, status: 'active' })
      .first();
    if (!delegationRow) return undefined;
    return {
      chain: toChain(chainRow),
      delegation: toDelegation(delegationRow),
    };
  }

  async updateAsyncTaskBinding(input: {
    chainId: string;
    binding: DelegationAsyncTaskBinding;
    nowIso: string;
  }): Promise<void> {
    await this.db<ChainRow>(CHAINS_TABLE)
      .where({ id: input.chainId })
      .update({
        async_task_binding_json: JSON.stringify(input.binding),
        updated_at: input.nowIso,
      });
  }

  async listRunnableDelegations(input: {
    nowIso: string;
    limit: number;
  }): Promise<DelegationRecord[]> {
    // A proactive-report chain waits for its task to end; it never runs a
    // child session.
    const rows = await this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ status: 'active' })
      .whereNotIn(
        'chain_id',
        this.db<ChainRow>(CHAINS_TABLE)
          .where({ use_case: 'proactive_report' })
          .select('id'),
      )
      .whereNotNull('encrypted_refresh_token')
      .andWhere('expires_at', '>', input.nowIso)
      .andWhere(qb => {
        qb.whereNull('next_dispatch_at').orWhere(
          'next_dispatch_at',
          '<=',
          input.nowIso,
        );
      })
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .limit(input.limit);
    return rows.map(toDelegation);
  }

  async listPendingReports(input: {
    nowIso: string;
    limit: number;
    rootSessionId?: string;
  }): Promise<DelegationRecord[]> {
    const query = this.db<DelegationRow>(DELEGATIONS_TABLE)
      .where({ status: 'reporting', report_pending: true })
      .whereNotNull('encrypted_refresh_token')
      .andWhere('expires_at', '>', input.nowIso)
      .andWhere(qb => {
        qb.whereNull('next_dispatch_at').orWhere(
          'next_dispatch_at',
          '<=',
          input.nowIso,
        );
      });
    if (input.rootSessionId) {
      query.andWhere('root_session_id', input.rootSessionId);
    }
    const rows = await query
      .orderBy('updated_at', 'asc')
      .orderBy('id', 'asc')
      .limit(input.limit);
    return rows.map(toDelegation);
  }

  async redispatchStep(input: {
    chainId: string;
    reportingDelegationId: string;
    newDelegation: CreateDelegationInput;
    maxStepsPerChain: number;
    nowIso: string;
  }): Promise<
    | { ok: true; chain: DelegationChainRecord; delegation: DelegationRecord }
    | { ok: false; reason: string }
  > {
    return this.db.transaction(async trx => {
      const chainQuery = trx<ChainRow>(CHAINS_TABLE).where({
        id: input.chainId,
      });
      if (isPostgres(trx)) chainQuery.forUpdate();
      const chain = await chainQuery.first();
      if (!chain) {
        return { ok: false, reason: 'Delegation chain not found' };
      }
      if (chain.tripped_at) {
        return {
          ok: false,
          reason: 'Delegation chain circuit breaker has tripped',
        };
      }
      if (chain.status !== 'reporting' && chain.status !== 'active') {
        return {
          ok: false,
          reason: `Delegation chain is not active (${chain.status})`,
        };
      }
      if (chain.expires_at <= input.nowIso) {
        return { ok: false, reason: 'Delegation chain has expired' };
      }
      const cap = Math.min(chain.max_steps, input.maxStepsPerChain, 10);
      if (chain.used_steps >= cap) {
        return {
          ok: false,
          reason: `Delegation chain step limit reached (${chain.used_steps}/${cap})`,
        };
      }

      const delegationRow = buildDelegationInsert(input.newDelegation);
      await trx<DelegationRow>(DELEGATIONS_TABLE).insert(delegationRow);
      await trx<DelegationRow>(DELEGATIONS_TABLE)
        .where({ id: input.reportingDelegationId })
        .update({
          report_pending: false,
          updated_at: input.nowIso,
        });
      await trx<ChainRow>(CHAINS_TABLE)
        .where({ id: input.chainId })
        .update({
          status: 'active',
          used_steps: chain.used_steps + 1,
          updated_at: input.nowIso,
        });

      const refreshedChain = await trx<ChainRow>(CHAINS_TABLE)
        .where({ id: input.chainId })
        .first();
      return {
        ok: true,
        chain: toChain(refreshedChain!),
        delegation: toDelegation(delegationRow),
      };
    });
  }

  async addDynamicStep(input: {
    chainId: string;
    step: DelegationDynamicStep;
    reservedSteps: number;
    maxStepsPerChain: number;
    nowIso: string;
  }): Promise<
    { ok: true; chain: DelegationChainRecord } | { ok: false; reason: string }
  > {
    return this.db.transaction(async trx => {
      const chainQuery = trx<ChainRow>(CHAINS_TABLE).where({
        id: input.chainId,
      });
      if (isPostgres(trx)) chainQuery.forUpdate();
      const chain = await chainQuery.first();
      if (!chain) {
        return { ok: false as const, reason: 'Delegation chain not found' };
      }
      if (chain.tripped_at) {
        return {
          ok: false as const,
          reason: 'Delegation chain circuit breaker has tripped',
        };
      }
      if (chain.status !== 'active') {
        return {
          ok: false as const,
          reason: `Delegation chain is not active (${chain.status})`,
        };
      }
      if (chain.expires_at <= input.nowIso) {
        return { ok: false as const, reason: 'Delegation chain has expired' };
      }
      const cap = Math.min(chain.max_steps, input.maxStepsPerChain, 10);
      const used = chain.used_steps + input.reservedSteps;
      if (used >= cap) {
        return {
          ok: false as const,
          reason: `Delegation chain step limit reached (${used}/${cap})`,
        };
      }
      const steps = [
        ...parseDynamicSteps(chain.dynamic_steps_json),
        input.step,
      ];
      await trx<ChainRow>(CHAINS_TABLE)
        .where({ id: input.chainId })
        .update({
          used_steps: chain.used_steps + 1,
          dynamic_steps_json: JSON.stringify(steps),
          updated_at: input.nowIso,
        });
      const refreshed = await trx<ChainRow>(CHAINS_TABLE)
        .where({ id: input.chainId })
        .first();
      return { ok: true as const, chain: toChain(refreshed!) };
    });
  }
}

async function invalidateChainInTrx(
  trx: Knex.Transaction,
  input: {
    chainId: string;
    status: DelegationTerminalStatus;
    endReason: string;
    endedAt: string;
  },
): Promise<{
  chain?: DelegationChainRecord;
  alreadyTerminal: boolean;
  delegationIds: string[];
  clearedCredentials: ClearedDelegationCredential[];
}> {
  const chainQuery = trx<ChainRow>(CHAINS_TABLE).where('id', input.chainId);
  if (isPostgres(trx)) {
    chainQuery.forUpdate();
  }
  const chainRow = await chainQuery.first();
  if (!chainRow) {
    return {
      alreadyTerminal: false,
      delegationIds: [],
      clearedCredentials: [],
    };
  }

  const delegationsQuery = trx<DelegationRow>(DELEGATIONS_TABLE).where(
    'chain_id',
    input.chainId,
  );
  if (isPostgres(trx)) {
    delegationsQuery.forUpdate();
  }
  const delegationRows = await delegationsQuery;
  const activeRows = delegationRows.filter(r =>
    ACTIVE_DELEGATION_STATUSES.includes(r.status as DelegationStatus),
  );
  const chainActive = ACTIVE_DELEGATION_STATUSES.includes(
    chainRow.status as DelegationStatus,
  );

  if (!chainActive && activeRows.length === 0) {
    return {
      chain: toChain(chainRow),
      alreadyTerminal: true,
      delegationIds: [],
      clearedCredentials: [],
    };
  }

  const delegationIds = activeRows.map(r => r.id);
  const clearedCredentials = toClearedCredentials(activeRows);

  if (delegationIds.length > 0) {
    await trx<DelegationRow>(DELEGATIONS_TABLE)
      .whereIn('id', delegationIds)
      .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
      .update({
        status: input.status,
        encrypted_refresh_token: null,
        next_renew_at: null,
        report_pending: false,
        ended_at: input.endedAt,
        end_reason: input.endReason,
        updated_at: input.endedAt,
      });
  }

  if (chainActive) {
    await trx<ChainRow>(CHAINS_TABLE)
      .where('id', input.chainId)
      .whereIn('status', [...ACTIVE_DELEGATION_STATUSES])
      .update({
        status: input.status,
        ended_at: input.endedAt,
        end_reason: input.endReason,
        updated_at: input.endedAt,
      });
  }

  if (input.status === 'cancelled' || input.status === 'expired') {
    await trx(PENDING_ACTIONS_TABLE)
      .where('chain_id', input.chainId)
      .where('status', 'pending')
      .update({
        status: input.status,
        updated_at: input.endedAt,
      });
  }

  const updatedChain = await trx<ChainRow>(CHAINS_TABLE)
    .where('id', input.chainId)
    .first();

  return {
    ...(updatedChain ? { chain: toChain(updatedChain) } : {}),
    alreadyTerminal: false,
    delegationIds,
    clearedCredentials,
  };
}

function buildDelegationInsert(input: CreateDelegationInput): DelegationRow {
  return {
    id: input.id,
    chain_id: input.chainId,
    parent_delegation_id: input.parentDelegationId ?? null,
    root_session_id: input.rootSessionId,
    child_session_id: input.childSessionId ?? null,
    owner_ref: input.ownerRef,
    depth: input.depth,
    status: input.status,
    plan_json: input.planJson,
    plan_hash: input.planHash,
    exchange_client_id: input.exchangeClientId,
    keycloak_sid: input.keycloakSid ?? null,
    encrypted_refresh_token: input.encryptedRefreshToken,
    last_renewed_at: input.lastRenewedAt,
    next_renew_at: input.nextRenewAt,
    report_pending: false,
    next_dispatch_at: null,
    dispatch_attempts: 0,
    expires_at: input.expiresAt,
    ended_at: null,
    end_reason: null,
    created_at: input.createdAt,
    updated_at: input.createdAt,
  };
}

function toDraft(row: DraftRow): DelegationDraftRecord {
  return {
    id: row.id,
    rootSessionId: row.root_session_id,
    ownerRef: row.owner_ref,
    status: row.status as DelegationDraftStatus,
    origin: row.origin,
    planJson: row.plan_json,
    planHash: row.plan_hash,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toPendingAction(row: PendingActionRow): DelegationPendingActionRecord {
  return {
    id: row.id,
    chainId: row.chain_id,
    delegationId: row.delegation_id,
    rootSessionId: row.root_session_id,
    sourceSessionId: row.source_session_id,
    sourceRunId: row.source_run_id,
    callId: row.call_id,
    ownerRef: row.owner_ref,
    toolId: row.tool_id,
    inputJson: row.input_json,
    schemaHash: row.schema_hash,
    reason: row.reason as DelegationPendingActionReason,
    status: row.status as DelegationPendingActionStatus,
    ...(row.decided_by !== null && { decidedBy: row.decided_by }),
    ...(row.decided_at !== null && { decidedAt: row.decided_at }),
    ...(row.result_status !== null && {
      resultStatus: row.result_status as 'ok' | 'error',
    }),
    ...(row.result_summary_json !== null && {
      resultSummaryJson: row.result_summary_json,
    }),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
