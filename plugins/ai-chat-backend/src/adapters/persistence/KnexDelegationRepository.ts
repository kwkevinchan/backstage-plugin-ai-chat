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
  type ClearedDelegationCredential,
  type CreateChainInput,
  type CreateDelegationInput,
  type DelegationApprovalMode,
  type DelegationChainRecord,
  type DelegationLockHandle,
  type DelegationRecord,
  type DelegationRepository,
  type DelegationStatus,
  type DelegationTerminalStatus,
  type DelegationUseCase,
} from '../../application/ports';
import { isPostgres } from './postgres';

const CHAINS_TABLE = 'delegation_chains';
const DELEGATIONS_TABLE = 'delegations';
const PENDING_ACTIONS_TABLE = 'delegation_pending_actions';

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

function toChain(row: ChainRow): DelegationChainRecord {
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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
  }): Promise<{
    chain: DelegationChainRecord;
    delegation: DelegationRecord;
  }> {
    return this.db.transaction(async trx => {
      const chainRow: ChainRow = {
        id: input.chain.id,
        root_session_id: input.chain.rootSessionId,
        owner_ref: input.chain.ownerRef,
        status: input.chain.status,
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
        started_at: input.chain.startedAt ?? null,
        ended_at: null,
        end_reason: null,
        created_at: input.chain.createdAt,
        updated_at: input.chain.createdAt,
      };
      await trx<ChainRow>(CHAINS_TABLE).insert(chainRow);

      const delegationRow = buildDelegationInsert(input.delegation);
      await trx<DelegationRow>(DELEGATIONS_TABLE).insert(delegationRow);

      return {
        chain: toChain(chainRow),
        delegation: toDelegation(delegationRow),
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
