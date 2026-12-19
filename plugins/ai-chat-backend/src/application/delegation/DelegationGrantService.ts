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

import type { Clock, IdGenerator } from '@kwkevinchan/ai-chat-harness';
import {
  ACTIVE_DELEGATION_STATUSES,
  DelegationTokenError,
  type AuditLog,
  type ClearedDelegationCredential,
  type CreateDelegationInput,
  type DelegationApprovalMode,
  type DelegationAsyncTaskBinding,
  type DelegationChainRecord,
  type DelegationCrypto,
  type DelegationOAuthClient,
  type DelegationRecord,
  type DelegationRepository,
  type DelegationStatus,
  type DelegationTerminalStatus,
  type DelegationTokenClient,
  type DelegationUseCase,
  type Logger,
} from '../ports';
import type {
  ChainInvalidatedEvent,
  DelegatedIdentityResolver,
} from './DelegatedIdentityResolver';

export type DelegationGrantServiceOptions = {
  delegations: DelegationRepository;
  crypto: DelegationCrypto;
  tokenClient: DelegationTokenClient;
  identityResolver: DelegatedIdentityResolver;
  audit: AuditLog;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  maxDepth: number;
  renewBeforeIdleSeconds: number;
  subDelegation?: {
    client?: DelegationOAuthClient;
    scopes: readonly string[];
  };
  onChainInvalidated?: (event: ChainInvalidatedEvent) => Promise<void> | void;
};

export type IssueGrantInput = {
  rootSessionId: string;
  ownerRef: string;
  subjectToken: string;
  useCase: DelegationUseCase;
  approvalMode: DelegationApprovalMode;
  status?: Extract<DelegationStatus, 'queued' | 'active'>;
  planJson: string;
  budget: {
    maxTotalTokens: number;
    maxToolCalls: number;
    maxSteps: number;
    maxWallClockSeconds: number;
  };
  circuitBreakerLimit: number;
  expiresAt: string;
  /** Set for a `proactive_report` chain: the one task it reports on. */
  asyncTask?: DelegationAsyncTaskBinding;
  maxActiveSubagentChainsPerUser?: number;
  signal?: AbortSignal;
};

export type IssueSubGrantInput = {
  parentDelegationId: string;
  childSessionId?: string;
  planJson: string;
  expiresAt: string;
  status?: Extract<DelegationStatus, 'queued' | 'active'>;
  /**
   * Re-runs a step at the same nesting level as the parent: the child keeps the
   * parent's depth and is not subject to the maximum nesting depth.
   */
  redispatch?: boolean;
  signal?: AbortSignal;
};

export type RevokeChainInput = {
  chainId: string;
  status?: DelegationTerminalStatus;
  endReason: string;
  forceRevokeKeycloak?: boolean;
  auditEvent?: 'delegation-revoke' | 'delegation-expire';
  signal?: AbortSignal;
};

export type RevokeDelegationInput = {
  delegationId: string;
  status?: DelegationTerminalStatus;
  endReason: string;
  forceRevokeKeycloak?: boolean;
  signal?: AbortSignal;
};

/**
 * Mints top-level and child delegation grants, encrypts refresh tokens with
 * the dedicated delegation JWE key, and performs reference-counted revocation
 * so revoking one chain does not invalidate active sibling delegations.
 */
export class DelegationGrantService {
  constructor(private readonly options: DelegationGrantServiceOptions) {}

  /**
   * Mints a top-level delegation grant from a user-present IdP access token
   * using RFC 8693 Standard Token Exchange V2 (`requested_token_type=refresh_token`).
   */
  async issueGrant(input: IssueGrantInput): Promise<{
    chain: DelegationChainRecord;
    delegation: DelegationRecord;
    queuedAheadCount?: number;
  }> {
    if (!input.subjectToken) {
      throw new DelegationTokenError(
        'Missing subject token for delegation grant',
        {
          code: 'unauthorized',
          permanent: true,
        },
      );
    }
    const exchanged = await this.options.tokenClient.exchangeFromSubject({
      subjectToken: input.subjectToken,
      signal: input.signal,
    });
    if (!exchanged.refreshToken) {
      throw new DelegationTokenError(
        'Delegation token exchange did not return a refresh token',
        { code: 'malformed_response', permanent: true },
      );
    }

    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const nextRenewAt = new Date(
      now.getTime() + this.options.renewBeforeIdleSeconds * 1000,
    ).toISOString();
    const chainId = this.options.ids.next();
    const delegationId = this.options.ids.next();
    const status = input.status ?? 'active';
    const exchangeClientId = this.options.tokenClient.defaultClientId;
    const encryptedRefreshToken = this.options.crypto.encryptRefreshToken(
      exchanged.refreshToken,
      {
        delegationId,
        chainId,
        ownerRef: input.ownerRef,
        exchangeClientId,
      },
    );
    const planHash = this.options.crypto.hashPlan(input.planJson);

    const created =
      await this.options.delegations.createChainWithRootDelegation({
        ...(input.maxActiveSubagentChainsPerUser !== undefined && {
          maxActiveSubagentChainsPerUser: input.maxActiveSubagentChainsPerUser,
        }),
        chain: {
          id: chainId,
          rootSessionId: input.rootSessionId,
          ownerRef: input.ownerRef,
          status,
          useCase: input.useCase,
          approvalMode: input.approvalMode,
          maxTotalTokens: input.budget.maxTotalTokens,
          maxToolCalls: input.budget.maxToolCalls,
          maxSteps: input.budget.maxSteps,
          maxWallClockSeconds: input.budget.maxWallClockSeconds,
          circuitBreakerLimit: input.circuitBreakerLimit,
          expiresAt: input.expiresAt,
          ...(input.asyncTask ? { asyncTask: input.asyncTask } : {}),
          // A proactive report chain starts its wall-clock when the report begins
          // (see markDelegationReporting), not at dispatch: the task it reports
          // on may run for a long time first.
          ...(status === 'active' && !input.asyncTask
            ? { startedAt: nowIso }
            : {}),
          createdAt: nowIso,
        },
        delegation: {
          id: delegationId,
          chainId,
          rootSessionId: input.rootSessionId,
          ownerRef: input.ownerRef,
          depth: 0,
          status,
          planJson: input.planJson,
          planHash,
          exchangeClientId,
          ...(exchanged.sid ? { keycloakSid: exchanged.sid } : {}),
          encryptedRefreshToken,
          lastRenewedAt: nowIso,
          nextRenewAt,
          expiresAt: input.expiresAt,
          createdAt: nowIso,
        },
      });

    await this.recordAudit({
      eventId: 'delegation-issue',
      actorRef: input.ownerRef,
      sessionId: input.rootSessionId,
      chainId,
      delegationId,
      useCase: input.useCase,
      approvalMode: input.approvalMode,
    });

    return created;
  }

  /**
   * Mints a child delegation grant from an active parent delegation by
   * exchanging the parent's Keycloak access token (using a dedicated
   * sub-delegation client or optional scopes when configured).
   */
  async prepareSubGrant(input: IssueSubGrantInput): Promise<{
    parent: DelegationRecord;
    nextDepth: number;
    draft: CreateDelegationInput;
  }> {
    const parent = await this.options.delegations.getDelegation(
      input.parentDelegationId,
    );
    if (!parent || !ACTIVE_DELEGATION_STATUSES.includes(parent.status)) {
      throw new DelegationTokenError('Parent delegation is not active', {
        code: 'invalid_grant',
        permanent: true,
      });
    }
    const nextDepth = input.redispatch ? parent.depth : parent.depth + 1;
    if (!input.redispatch && nextDepth > this.options.maxDepth) {
      throw new Error(
        `Sub-delegation depth ${nextDepth} exceeds maximum depth ${this.options.maxDepth}`,
      );
    }

    const parentExpiryMs = Date.parse(parent.expiresAt);
    const requestedExpiryMs = Date.parse(input.expiresAt);
    if (Number.isNaN(requestedExpiryMs) || requestedExpiryMs > parentExpiryMs) {
      throw new Error(
        'Sub-delegation expiresAt cannot exceed parent delegation expiresAt',
      );
    }

    const parentKc = await this.options.identityResolver.getKeycloakAccessToken(
      parent.id,
      input.signal,
    );

    const subClient = this.options.subDelegation?.client;
    const subScopes = this.options.subDelegation?.scopes ?? [];
    const exchanged = await this.options.tokenClient.exchangeFromSubject({
      subjectToken: parentKc.accessToken,
      ...(subClient ? { client: subClient } : {}),
      ...(subScopes.length > 0 ? { scopes: subScopes } : {}),
      signal: input.signal,
    });
    if (!exchanged.refreshToken) {
      throw new DelegationTokenError(
        'Sub-delegation token exchange did not return a refresh token',
        { code: 'malformed_response', permanent: true },
      );
    }

    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const nextRenewAt = new Date(
      now.getTime() + this.options.renewBeforeIdleSeconds * 1000,
    ).toISOString();
    const delegationId = this.options.ids.next();
    const exchangeClientId =
      subClient?.clientId ?? this.options.tokenClient.defaultClientId;
    const encryptedRefreshToken = this.options.crypto.encryptRefreshToken(
      exchanged.refreshToken,
      {
        delegationId,
        chainId: parent.chainId,
        ownerRef: parent.ownerRef,
        exchangeClientId,
      },
    );

    const childSid = exchanged.sid ?? parent.keycloakSid;
    const draft: CreateDelegationInput = {
      id: delegationId,
      chainId: parent.chainId,
      parentDelegationId: parent.id,
      rootSessionId: parent.rootSessionId,
      ...(input.childSessionId ? { childSessionId: input.childSessionId } : {}),
      ownerRef: parent.ownerRef,
      depth: nextDepth,
      status: input.status ?? 'active',
      planJson: input.planJson,
      planHash: this.options.crypto.hashPlan(input.planJson),
      exchangeClientId,
      ...(childSid ? { keycloakSid: childSid } : {}),
      encryptedRefreshToken,
      lastRenewedAt: nowIso,
      nextRenewAt,
      expiresAt: input.expiresAt,
      createdAt: nowIso,
    };

    return { parent, nextDepth, draft };
  }

  async issueSubGrant(
    input: IssueSubGrantInput,
  ): Promise<{ delegation: DelegationRecord }> {
    const { parent, nextDepth, draft } = await this.prepareSubGrant(input);
    const child = await this.options.delegations.createChildDelegation(draft);

    await this.recordAudit({
      eventId: 'delegation-sub-issue',
      actorRef: parent.ownerRef,
      sessionId: parent.rootSessionId,
      chainId: parent.chainId,
      delegationId: draft.id,
      parentDelegationId: parent.id,
      depth: nextDepth,
    });

    return { delegation: child };
  }

  /**
   * Revokes or finalizes an entire chain, immediately clearing all stored
   * encrypted refresh tokens and calling Keycloak `/revoke` only when no other
   * active delegation shares `(ownerRef, keycloakSid, exchangeClientId)`
   * (unless `forceRevokeKeycloak` is true).
   */
  async revokeChain(input: RevokeChainInput): Promise<{
    delegationIds: string[];
    keycloakRevoked: boolean;
  }> {
    const nowIso = this.options.clock.now().toISOString();
    const status = input.status ?? 'cancelled';
    const result = await this.options.delegations.invalidateChain({
      chainId: input.chainId,
      status,
      endReason: input.endReason,
      endedAt: nowIso,
    });

    if (result.alreadyTerminal) {
      return { delegationIds: [], keycloakRevoked: false };
    }

    this.options.identityResolver.evictMany(result.delegationIds);

    if (result.chain && this.options.onChainInvalidated) {
      try {
        await this.options.onChainInvalidated({
          chainId: result.chain.id,
          rootSessionId: result.chain.rootSessionId,
          ownerRef: result.chain.ownerRef,
          delegationIds: result.delegationIds,
          reason: input.endReason,
        });
      } catch (error) {
        this.options.logger.warn('Delegation invalidation hook failed', {
          chainId: result.chain.id,
          error: error instanceof Error ? error.name : 'failed',
        });
      }
    }

    const { keycloakRevoked, skippedForSibling } =
      await this.revokeKeycloakIfUnshared({
        credentials: result.clearedCredentials,
        excludeDelegationIds: result.delegationIds,
        forceRevokeKeycloak: input.forceRevokeKeycloak ?? false,
        signal: input.signal,
      });

    if (result.chain) {
      await this.recordAudit({
        eventId: input.auditEvent ?? 'delegation-revoke',
        actorRef: result.chain.ownerRef,
        sessionId: result.chain.rootSessionId,
        chainId: result.chain.id,
        delegationId: result.delegationIds[0] ?? result.chain.id,
        keycloakRevoked,
        reason: skippedForSibling ? 'sibling_active' : input.endReason,
      });
    }

    return {
      delegationIds: result.delegationIds,
      keycloakRevoked,
    };
  }

  /**
   * Revokes a single delegation and all its descendants, clearing stored
   * ciphertexts immediately and performing reference-counted Keycloak `/revoke`.
   */
  async revokeDelegation(input: RevokeDelegationInput): Promise<{
    revokedIds: string[];
    keycloakRevoked: boolean;
  }> {
    const nowIso = this.options.clock.now().toISOString();
    const status = input.status ?? 'cancelled';
    const result = await this.options.delegations.revokeDelegationTree({
      delegationId: input.delegationId,
      status,
      endReason: input.endReason,
      endedAt: nowIso,
    });

    if (result.revokedIds.length === 0) {
      return { revokedIds: [], keycloakRevoked: false };
    }

    this.options.identityResolver.evictMany(result.revokedIds);

    const { keycloakRevoked, skippedForSibling } =
      await this.revokeKeycloakIfUnshared({
        credentials: result.clearedCredentials,
        excludeDelegationIds: result.revokedIds,
        forceRevokeKeycloak: input.forceRevokeKeycloak ?? false,
        signal: input.signal,
      });

    if (result.chainId && result.rootSessionId && result.ownerRef) {
      await this.recordAudit({
        eventId: 'delegation-revoke',
        actorRef: result.ownerRef,
        sessionId: result.rootSessionId,
        chainId: result.chainId,
        delegationId: input.delegationId,
        keycloakRevoked,
        reason: skippedForSibling ? 'sibling_active' : input.endReason,
      });
    }

    return {
      revokedIds: result.revokedIds,
      keycloakRevoked,
    };
  }

  /**
   * Reference-counted Keycloak RFC 7009 `/revoke`: for each distinct
   * `(ownerRef, keycloakSid, exchangeClientId)` cleared, invokes `/revoke`
   * only when no other active delegation shares that tuple (or
   * `(ownerRef, exchangeClientId)` when `keycloakSid` is absent), unless
   * `forceRevokeKeycloak` is true.
   */
  async revokeKeycloakIfUnshared(input: {
    credentials: readonly ClearedDelegationCredential[];
    excludeDelegationIds: readonly string[];
    forceRevokeKeycloak: boolean;
    signal?: AbortSignal;
  }): Promise<{ keycloakRevoked: boolean; skippedForSibling: boolean }> {
    const byKey = new Map<string, ClearedDelegationCredential>();
    for (const cred of input.credentials) {
      const key = `${cred.ownerRef}\0${cred.keycloakSid ?? ''}\0${
        cred.exchangeClientId
      }`;
      if (!byKey.has(key)) {
        byKey.set(key, cred);
      }
    }

    let keycloakRevoked = false;
    let skippedForSibling = false;

    for (const cred of byKey.values()) {
      if (!input.forceRevokeKeycloak) {
        const otherActive =
          await this.options.delegations.countOtherActiveForClient({
            ownerRef: cred.ownerRef,
            ...(cred.keycloakSid ? { keycloakSid: cred.keycloakSid } : {}),
            exchangeClientId: cred.exchangeClientId,
            excludeDelegationIds: input.excludeDelegationIds,
          });
        if (otherActive > 0) {
          skippedForSibling = true;
          continue;
        }
      }

      try {
        const refreshToken = this.options.crypto.decryptRefreshToken(
          cred.encryptedRefreshToken,
          {
            delegationId: cred.delegationId,
            chainId: cred.chainId,
            ownerRef: cred.ownerRef,
            exchangeClientId: cred.exchangeClientId,
          },
        );
        const subClient = this.options.subDelegation?.client;
        const client =
          subClient && subClient.clientId === cred.exchangeClientId
            ? subClient
            : undefined;
        await this.options.tokenClient.revoke({
          refreshToken,
          client,
          signal: input.signal,
        });
        keycloakRevoked = true;
      } catch (error) {
        this.options.logger.warn(
          'Could not revoke delegation token at Keycloak',
          {
            chainId: cred.chainId,
            delegationId: cred.delegationId,
            error: describeError(error),
          },
        );
      }
    }

    return { keycloakRevoked, skippedForSibling };
  }

  private async recordAudit(
    event: Parameters<AuditLog['begin']>[0],
  ): Promise<void> {
    try {
      const span = await this.options.audit.begin(event);
      await span.success();
    } catch (error) {
      this.options.logger.warn('Could not record delegation audit event', {
        eventId: event.eventId,
        error: error instanceof Error ? error.name : 'failed',
      });
    }
  }
}

function describeError(error: unknown): string {
  if (error instanceof DelegationTokenError) {
    return error.code;
  }
  if (error instanceof Error) {
    return error.name;
  }
  return 'failed';
}
