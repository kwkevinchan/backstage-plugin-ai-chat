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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import {
  ACTIVE_DELEGATION_STATUSES,
  DelegationTokenError,
  type AuditLog,
  type ClearedDelegationCredential,
  type DelegationCrypto,
  type DelegationNotifier,
  type DelegationOAuthClient,
  type DelegationRecord,
  type DelegationRepository,
  type DelegationTokenClient,
  type Logger,
} from '../ports';
import type {
  ChainInvalidatedEvent,
  DelegatedIdentityResolver,
} from './DelegatedIdentityResolver';
import type { DelegationGrantService } from './DelegationGrantService';

export const DEFAULT_RENEW_DELEGATIONS_BATCH_SIZE = 50;

export type RenewDelegationsOptions = {
  delegations: DelegationRepository;
  crypto: DelegationCrypto;
  tokenClient: DelegationTokenClient;
  identityResolver: DelegatedIdentityResolver;
  grants: Pick<DelegationGrantService, 'revokeKeycloakIfUnshared'>;
  audit: AuditLog;
  notifier: DelegationNotifier;
  clock: Clock;
  logger: Logger;
  renewBeforeIdleSeconds: number;
  notificationLinkPath: string;
  batchSize?: number;
  subDelegationClient?: DelegationOAuthClient;
  getSessionTitle?: (sessionId: string) => Promise<string | undefined>;
  onChainInvalidated?: (event: ChainInvalidatedEvent) => Promise<void> | void;
};

export type RenewDelegationsSummary = {
  checked: number;
  renewed: number;
  expired: number;
  failed: number;
  skipped: number;
};

/**
 * Global background renewal task (`ai-chat-renew-delegations`).
 *
 * Loops across batches until all due delegations are processed or the
 * scheduler's `AbortSignal` fires. For each due delegation, acquires a
 * database row lock (`FOR UPDATE` on PostgreSQL), re-reads the latest
 * encrypted refresh token, refreshes with Keycloak, and persists any rotated
 * refresh token before committing.
 *
 * - Permanent grant rejection (`400 invalid_grant`, user logout, SSO Max
 *   expiry, or revocation): marks the chain `expired`, clears stored
 *   ciphertexts, notifies the owner via Backstage Notifications, and records
 *   `delegation-renew-failed`.
 * - Client configuration error (`401` / `invalid_client`): logs an error and
 *   records one `delegation-renew-failed` audit event for that OAuth client
 *   without invalidating grants or sending notifications, skips only remaining
 *   grants sharing the same `exchangeClientId` in the current tick, and allows
 *   other clients (e.g. primary vs. sub-delegation) to continue renewing.
 */
export class RenewDelegations {
  private readonly batchSize: number;

  constructor(private readonly options: RenewDelegationsOptions) {
    this.batchSize = options.batchSize ?? DEFAULT_RENEW_DELEGATIONS_BATCH_SIZE;
  }

  async execute(signal?: AbortSignal): Promise<RenewDelegationsSummary> {
    const summary: RenewDelegationsSummary = {
      checked: 0,
      renewed: 0,
      expired: 0,
      failed: 0,
      skipped: 0,
    };

    const attempted = new Set<string>();
    const failedClientIds = new Set<string>();
    let cursor: { nextRenewAt: string; id: string } | undefined;

    while (!signal?.aborted) {
      const now = this.options.clock.now();
      const nowIso = now.toISOString();
      const nowMs = now.getTime();

      const due = await this.options.delegations.listDueForRenewal({
        now: nowIso,
        limit: this.batchSize,
        ...(cursor ? { after: cursor } : {}),
        ...(failedClientIds.size > 0
          ? { excludeClientIds: [...failedClientIds] }
          : {}),
      });
      if (due.length === 0) {
        break;
      }

      const last = due[due.length - 1];
      const nextCursor = last.nextRenewAt
        ? { nextRenewAt: last.nextRenewAt, id: last.id }
        : undefined;

      for (const candidate of due) {
        if (signal?.aborted) break;
        if (
          attempted.has(candidate.id) ||
          failedClientIds.has(candidate.exchangeClientId)
        ) {
          summary.skipped += 1;
          continue;
        }
        attempted.add(candidate.id);
        summary.checked += 1;

        try {
          const failedClientId = await this.renewOne(
            candidate,
            nowIso,
            nowMs,
            summary,
            signal,
          );
          if (failedClientId) {
            failedClientIds.add(failedClientId);
          }
        } catch (error) {
          this.options.logger.warn(
            'Unexpected error renewing delegation grant; continuing batch',
            {
              delegationId: candidate.id,
              chainId: candidate.chainId,
              error: describeError(error),
            },
          );
        }
      }

      if (due.length < this.batchSize || !nextCursor) {
        break;
      }
      cursor = nextCursor;
    }

    return summary;
  }

  private async renewOne(
    candidate: DelegationRecord,
    nowIso: string,
    nowMs: number,
    summary: RenewDelegationsSummary,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    type LockResult =
      | { kind: 'skipped' }
      | { kind: 'renewed' }
      | { kind: 'transient_error'; errorName: string }
      | { kind: 'client_config_error'; row: DelegationRecord; status?: number }
      | {
          kind: 'expired';
          row: DelegationRecord;
          delegationIds: string[];
          clearedCredentials: ClearedDelegationCredential[];
        }
      | {
          kind: 'failed_invalidated';
          row: DelegationRecord;
          delegationIds: string[];
          errorName: string;
        };

    const outcome =
      await this.options.delegations.withLockedDelegation<LockResult>(
        candidate.id,
        async handle => {
          const row = handle.delegation;
          if (
            !ACTIVE_DELEGATION_STATUSES.includes(row.status) ||
            !row.encryptedRefreshToken
          ) {
            return { kind: 'skipped' };
          }
          if (row.nextRenewAt && row.nextRenewAt > nowIso) {
            return { kind: 'skipped' };
          }
          if (Date.parse(row.expiresAt) <= nowMs) {
            const cleared = await handle.invalidateChain({
              status: 'expired',
              endReason: 'grant_expired',
              endedAt: nowIso,
            });
            return {
              kind: 'expired',
              row,
              delegationIds: cleared.delegationIds,
              clearedCredentials: cleared.clearedCredentials,
            };
          }

          let plaintextRefresh: string;
          try {
            plaintextRefresh = this.options.crypto.decryptRefreshToken(
              row.encryptedRefreshToken,
              {
                delegationId: row.id,
                chainId: row.chainId,
                ownerRef: row.ownerRef,
                exchangeClientId: row.exchangeClientId,
              },
            );
          } catch (error) {
            const cleared = await handle.invalidateChain({
              status: 'expired',
              endReason: 'renewal_failed',
              endedAt: nowIso,
            });
            return {
              kind: 'failed_invalidated',
              row,
              delegationIds: cleared.delegationIds,
              errorName: error instanceof Error ? error.name : 'decrypt_failed',
            };
          }

          const sub = this.options.subDelegationClient;
          const client =
            sub && sub.clientId === row.exchangeClientId ? sub : undefined;

          try {
            const refreshed = await this.options.tokenClient.refresh({
              refreshToken: plaintextRefresh,
              client,
              signal,
            });
            const nextPlainRefresh = refreshed.refreshToken ?? plaintextRefresh;
            const nextCipher = this.options.crypto.encryptRefreshToken(
              nextPlainRefresh,
              {
                delegationId: row.id,
                chainId: row.chainId,
                ownerRef: row.ownerRef,
                exchangeClientId: row.exchangeClientId,
              },
            );
            const nextRenewAt = new Date(
              nowMs + this.options.renewBeforeIdleSeconds * 1000,
            ).toISOString();
            await handle.updateRenewed({
              encryptedRefreshToken: nextCipher,
              ...(refreshed.sid ? { keycloakSid: refreshed.sid } : {}),
              lastRenewedAt: nowIso,
              nextRenewAt,
              updatedAt: nowIso,
            });
            return { kind: 'renewed' };
          } catch (error) {
            if (
              error instanceof DelegationTokenError &&
              error.code === 'client_config_error'
            ) {
              return {
                kind: 'client_config_error',
                row,
                ...(error.status !== undefined && { status: error.status }),
              };
            }
            if (error instanceof DelegationTokenError && error.permanent) {
              const cleared = await handle.invalidateChain({
                status: 'expired',
                endReason: 'renewal_failed',
                endedAt: nowIso,
              });
              return {
                kind: 'failed_invalidated',
                row,
                delegationIds: cleared.delegationIds,
                errorName: error.code,
              };
            }
            return {
              kind: 'transient_error',
              errorName: describeError(error),
            };
          }
        },
      );

    if (!outcome || outcome.kind === 'skipped') {
      summary.skipped += 1;
      return undefined;
    }

    if (outcome.kind === 'renewed') {
      summary.renewed += 1;
      return undefined;
    }

    if (outcome.kind === 'client_config_error') {
      this.options.logger.error(
        'Delegation client configuration error during renewal; skipping this client for the rest of the tick and keeping delegations active for retry',
        {
          delegationId: outcome.row.id,
          chainId: outcome.row.chainId,
          exchangeClientId: outcome.row.exchangeClientId,
          error: 'client_config_error',
          ...(outcome.status !== undefined && { status: outcome.status }),
        },
      );
      await this.recordAudit({
        eventId: 'delegation-renew-failed',
        actorRef: outcome.row.ownerRef,
        sessionId: outcome.row.rootSessionId,
        chainId: outcome.row.chainId,
        delegationId: outcome.row.id,
        errorName: 'client_config_error',
      });
      return outcome.row.exchangeClientId;
    }

    if (outcome.kind === 'transient_error') {
      this.options.logger.warn(
        'Transient error renewing delegation grant; will retry on next tick',
        {
          delegationId: candidate.id,
          chainId: candidate.chainId,
          error: outcome.errorName,
        },
      );
      return undefined;
    }

    if (outcome.kind === 'expired') {
      summary.expired += 1;
      this.options.identityResolver.evictMany(outcome.delegationIds);
      await this.invokeInvalidatedHook(
        outcome.row,
        outcome.delegationIds,
        'grant_expired',
      );
      const { keycloakRevoked, skippedForSibling } =
        await this.options.grants.revokeKeycloakIfUnshared({
          credentials: outcome.clearedCredentials,
          excludeDelegationIds: outcome.delegationIds,
          forceRevokeKeycloak: false,
          signal,
        });
      await this.recordAudit({
        eventId: 'delegation-expire',
        actorRef: outcome.row.ownerRef,
        sessionId: outcome.row.rootSessionId,
        chainId: outcome.row.chainId,
        delegationId: outcome.row.id,
        keycloakRevoked,
        reason: skippedForSibling ? 'sibling_active' : 'grant_expired',
      });
      await this.notifyOwner(outcome.row);
      return undefined;
    }

    if (outcome.kind === 'failed_invalidated') {
      summary.failed += 1;
      this.options.identityResolver.evictMany(outcome.delegationIds);
      await this.invokeInvalidatedHook(
        outcome.row,
        outcome.delegationIds,
        'renewal_failed',
      );
      await this.recordAudit({
        eventId: 'delegation-renew-failed',
        actorRef: outcome.row.ownerRef,
        sessionId: outcome.row.rootSessionId,
        chainId: outcome.row.chainId,
        delegationId: outcome.row.id,
        errorName: outcome.errorName,
      });
      await this.notifyOwner(outcome.row);
    }

    return undefined;
  }

  private async invokeInvalidatedHook(
    row: DelegationRecord,
    delegationIds: string[],
    reason: string,
  ): Promise<void> {
    if (!this.options.onChainInvalidated) return;
    try {
      await this.options.onChainInvalidated({
        chainId: row.chainId,
        rootSessionId: row.rootSessionId,
        ownerRef: row.ownerRef,
        delegationIds,
        reason,
      });
    } catch (error) {
      this.options.logger.warn('Delegation invalidation hook failed', {
        chainId: row.chainId,
        error: error instanceof Error ? error.name : 'failed',
      });
    }
  }

  private async notifyOwner(row: DelegationRecord): Promise<void> {
    let sessionTitle: string | undefined;
    if (this.options.getSessionTitle) {
      try {
        sessionTitle = await this.options.getSessionTitle(row.rootSessionId);
      } catch {
        sessionTitle = undefined;
      }
    }
    const link = `${this.options.notificationLinkPath}/${encodeURIComponent(
      row.rootSessionId,
    )}`;
    await this.options.notifier.notifyDelegationExpired({
      ownerRef: row.ownerRef,
      sessionId: row.rootSessionId,
      chainId: row.chainId,
      ...(sessionTitle ? { sessionTitle } : {}),
      link,
    });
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
  return 'transient_error';
}
