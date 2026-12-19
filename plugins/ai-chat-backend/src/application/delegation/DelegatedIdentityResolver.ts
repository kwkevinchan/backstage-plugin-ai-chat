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
  type BackstageUserTokenClient,
  type ClearedDelegationCredential,
  type DelegationCrypto,
  type DelegationNotifier,
  type DelegationOAuthClient,
  type DelegationRecord,
  type DelegationRepository,
  type DelegationTokenClient,
  type Logger,
} from '../ports';

export type ChainInvalidatedEvent = {
  chainId: string;
  rootSessionId: string;
  ownerRef: string;
  delegationIds: string[];
  reason: string;
};

export type RevokeKeycloakHelper = (input: {
  credentials: readonly ClearedDelegationCredential[];
  excludeDelegationIds: readonly string[];
  forceRevokeKeycloak: boolean;
  signal?: AbortSignal;
}) => Promise<{ keycloakRevoked: boolean; skippedForSibling: boolean }>;

export type DelegatedIdentityResolverOptions = {
  delegations: DelegationRepository;
  crypto: DelegationCrypto;
  tokenClient: DelegationTokenClient;
  backstageTokenClient: BackstageUserTokenClient;
  audit: AuditLog;
  notifier: DelegationNotifier;
  clock: Clock;
  logger: Logger;
  renewBeforeIdleSeconds: number;
  backstageTokenBufferSeconds: number;
  notificationLinkPath: string;
  subDelegationClient?: DelegationOAuthClient;
  getSessionTitle?: (sessionId: string) => Promise<string | undefined>;
  onChainInvalidated?: (event: ChainInvalidatedEvent) => Promise<void> | void;
  revokeKeycloakIfUnshared?: RevokeKeycloakHelper;
};

export type ResolvedBackstageUserToken = {
  token: string;
  ownerRef: string;
  expiresAt: Date;
};

type CachedToken = {
  token: string;
  ownerRef: string;
  expiresAtMs: number;
};

/**
 * Acquires and caches Backstage user tokens for active delegation grants via
 * cluster-internal `keycloak-bearer` refresh. Cache lifetime is strictly
 * bounded by `min(keycloakAccessExp, backstageTokenExp) - bufferSeconds` and
 * never exceeds the Keycloak access token expiry.
 *
 * Every cache hit (and post-exchange cache write) verifies against the
 * database that the delegation is still active with its ciphertext intact so
 * revocations take effect immediately across replicas and concurrent calls.
 */
export class DelegatedIdentityResolver {
  private readonly cache = new Map<string, CachedToken>();
  private revokeHelper?: RevokeKeycloakHelper;

  constructor(private readonly options: DelegatedIdentityResolverOptions) {
    this.revokeHelper = options.revokeKeycloakIfUnshared;
  }

  /** Attaches the reference-counted Keycloak revocation helper after wiring. */
  setRevokeHelper(helper: RevokeKeycloakHelper): void {
    this.revokeHelper = helper;
  }

  /** Evicts a single delegation's cached Backstage user token. */
  evict(delegationId: string): void {
    this.cache.delete(delegationId);
  }

  /** Evicts cached Backstage user tokens for all given delegation IDs. */
  evictMany(delegationIds: readonly string[]): void {
    for (const id of delegationIds) {
      this.cache.delete(id);
    }
  }

  /**
   * Returns a valid Backstage user token whose principal is the delegation's
   * `ownerRef`. On cache hit, verifies via a single-row lookup that the grant
   * is still active and has not been revoked on another replica.
   */
  async getBackstageUserToken(
    delegationId: string,
    signal?: AbortSignal,
  ): Promise<ResolvedBackstageUserToken> {
    const now = this.options.clock.now();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const cached = this.cache.get(delegationId);
    if (cached && cached.expiresAtMs > nowMs) {
      const stillActive = await this.options.delegations.isActiveGrant(
        delegationId,
        nowIso,
      );
      if (stillActive) {
        return {
          token: cached.token,
          ownerRef: cached.ownerRef,
          expiresAt: new Date(cached.expiresAtMs),
        };
      }
      this.cache.delete(delegationId);
      throw new DelegationTokenError(
        'Delegation grant is not active or no longer exists',
        { code: 'invalid_grant', permanent: true },
      );
    }
    this.cache.delete(delegationId);

    const kc = await this.getKeycloakAccessToken(delegationId, signal);
    const bs =
      await this.options.backstageTokenClient.exchangeForBackstageUserToken({
        keycloakAccessToken: kc.accessToken,
        signal,
      });

    if (!bs.userEntityRef || bs.userEntityRef !== kc.ownerRef) {
      this.options.logger.warn(
        'Backstage user token principal missing or mismatched for delegation',
        {
          delegationId,
          chainId: kc.delegation.chainId,
          reason: !bs.userEntityRef
            ? 'missing_principal'
            : 'principal_mismatch',
        },
      );
      throw new DelegationTokenError(
        !bs.userEntityRef
          ? 'Backstage user token response is missing userEntityRef'
          : 'Backstage user token principal does not match delegation owner',
        { code: 'unauthorized', permanent: true },
      );
    }

    const afterExchange = this.options.clock.now();
    const afterExchangeMs = afterExchange.getTime();
    const stillActiveAfter = await this.options.delegations.isActiveGrant(
      delegationId,
      afterExchange.toISOString(),
    );
    if (!stillActiveAfter) {
      this.cache.delete(delegationId);
      throw new DelegationTokenError(
        'Delegation grant is not active or no longer exists',
        { code: 'invalid_grant', permanent: true },
      );
    }

    const kcExpMs = kc.accessExpiresAt
      ? kc.accessExpiresAt.getTime()
      : bs.expiresAt.getTime();
    const rawMinMs = Math.min(kcExpMs, bs.expiresAt.getTime());
    const bufferMs = this.options.backstageTokenBufferSeconds * 1000;
    const boundedExpiryMs = Math.min(kcExpMs, rawMinMs - bufferMs);

    if (boundedExpiryMs > afterExchangeMs) {
      this.cache.set(delegationId, {
        token: bs.token,
        ownerRef: kc.ownerRef,
        expiresAtMs: boundedExpiryMs,
      });
    }

    return {
      token: bs.token,
      ownerRef: kc.ownerRef,
      expiresAt: new Date(Math.max(afterExchangeMs, boundedExpiryMs)),
    };
  }

  /**
   * Refreshes the delegation's stored refresh token under a row lock so
   * rotated refresh tokens are serialized and never overwritten. Used by both
   * Backstage token acquisition and sub-delegation minting.
   */
  async getKeycloakAccessToken(
    delegationId: string,
    signal?: AbortSignal,
  ): Promise<{
    accessToken: string;
    accessExpiresAt?: Date;
    ownerRef: string;
    delegation: DelegationRecord;
  }> {
    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();

    type LockOutcome =
      | {
          kind: 'ok';
          accessToken: string;
          accessExpiresAt?: Date;
          delegation: DelegationRecord;
        }
      | {
          kind: 'inactive';
        }
      | {
          kind: 'invalidated';
          row: DelegationRecord;
          delegationIds: string[];
          clearedCredentials: ClearedDelegationCredential[];
          errorName: string;
          reason: 'grant_expired' | 'renewal_failed';
        };

    const outcome =
      await this.options.delegations.withLockedDelegation<LockOutcome>(
        delegationId,
        async handle => {
          const row = handle.delegation;
          if (
            !ACTIVE_DELEGATION_STATUSES.includes(row.status) ||
            !row.encryptedRefreshToken
          ) {
            return { kind: 'inactive' };
          }
          if (Date.parse(row.expiresAt) <= nowMs) {
            const cleared = await handle.invalidateChain({
              status: 'expired',
              endReason: 'grant_expired',
              endedAt: nowIso,
            });
            return {
              kind: 'invalidated',
              row,
              delegationIds: cleared.delegationIds,
              clearedCredentials: cleared.clearedCredentials,
              errorName: 'grant_expired',
              reason: 'grant_expired',
            };
          }

          const plaintextRefresh = this.options.crypto.decryptRefreshToken(
            row.encryptedRefreshToken,
            {
              delegationId: row.id,
              chainId: row.chainId,
              ownerRef: row.ownerRef,
              exchangeClientId: row.exchangeClientId,
            },
          );
          const client = this.clientOverrideFor(row.exchangeClientId);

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
            const updated = await handle.updateRenewed({
              encryptedRefreshToken: nextCipher,
              ...(refreshed.sid ? { keycloakSid: refreshed.sid } : {}),
              lastRenewedAt: nowIso,
              nextRenewAt,
              updatedAt: nowIso,
            });
            return {
              kind: 'ok',
              accessToken: refreshed.accessToken,
              ...(refreshed.accessExpiresAt && {
                accessExpiresAt: refreshed.accessExpiresAt,
              }),
              delegation: updated,
            };
          } catch (error) {
            if (error instanceof DelegationTokenError && error.permanent) {
              const cleared = await handle.invalidateChain({
                status: 'expired',
                endReason: 'renewal_failed',
                endedAt: nowIso,
              });
              return {
                kind: 'invalidated',
                row,
                delegationIds: cleared.delegationIds,
                clearedCredentials: cleared.clearedCredentials,
                errorName: error.code,
                reason: 'renewal_failed',
              };
            }
            if (
              error instanceof DelegationTokenError &&
              error.code === 'client_config_error'
            ) {
              this.options.logger.error(
                'Delegation client configuration error during token refresh; keeping delegation active',
                {
                  delegationId: row.id,
                  chainId: row.chainId,
                  error: error.code,
                  ...(error.status !== undefined && { status: error.status }),
                },
              );
            }
            throw error;
          }
        },
      );

    if (!outcome || outcome.kind === 'inactive') {
      throw new DelegationTokenError(
        'Delegation grant is not active or no longer exists',
        { code: 'invalid_grant', permanent: true },
      );
    }

    if (outcome.kind === 'invalidated') {
      this.evictMany(outcome.delegationIds);
      await this.handleInvalidatedSideEffects(outcome, signal);
      throw new DelegationTokenError(
        `Delegation grant invalidated (${outcome.reason})`,
        { code: 'invalid_grant', permanent: true },
      );
    }

    return {
      accessToken: outcome.accessToken,
      ...(outcome.accessExpiresAt && {
        accessExpiresAt: outcome.accessExpiresAt,
      }),
      ownerRef: outcome.delegation.ownerRef,
      delegation: outcome.delegation,
    };
  }

  private clientOverrideFor(
    exchangeClientId: string,
  ): DelegationOAuthClient | undefined {
    const sub = this.options.subDelegationClient;
    if (sub && sub.clientId === exchangeClientId) {
      return sub;
    }
    return undefined;
  }

  private async handleInvalidatedSideEffects(
    input: {
      row: DelegationRecord;
      delegationIds: string[];
      clearedCredentials: ClearedDelegationCredential[];
      errorName: string;
      reason: 'grant_expired' | 'renewal_failed';
    },
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.options.onChainInvalidated) {
      try {
        await this.options.onChainInvalidated({
          chainId: input.row.chainId,
          rootSessionId: input.row.rootSessionId,
          ownerRef: input.row.ownerRef,
          delegationIds: input.delegationIds,
          reason: input.reason,
        });
      } catch (error) {
        this.options.logger.warn('Delegation invalidation hook failed', {
          chainId: input.row.chainId,
          error: error instanceof Error ? error.name : 'failed',
        });
      }
    }

    let keycloakRevoked = false;
    let skippedForSibling = false;
    if (input.reason === 'grant_expired' && this.revokeHelper) {
      try {
        const revoked = await this.revokeHelper({
          credentials: input.clearedCredentials,
          excludeDelegationIds: input.delegationIds,
          forceRevokeKeycloak: false,
          signal,
        });
        keycloakRevoked = revoked.keycloakRevoked;
        skippedForSibling = revoked.skippedForSibling;
      } catch (error) {
        this.options.logger.warn(
          'Could not revoke Keycloak session for expired delegation',
          {
            delegationId: input.row.id,
            chainId: input.row.chainId,
            error: error instanceof Error ? error.name : 'failed',
          },
        );
      }
    }

    try {
      const span = await this.options.audit.begin(
        input.reason === 'renewal_failed'
          ? {
              eventId: 'delegation-renew-failed',
              actorRef: input.row.ownerRef,
              sessionId: input.row.rootSessionId,
              chainId: input.row.chainId,
              delegationId: input.row.id,
              errorName: input.errorName,
            }
          : {
              eventId: 'delegation-expire',
              actorRef: input.row.ownerRef,
              sessionId: input.row.rootSessionId,
              chainId: input.row.chainId,
              delegationId: input.row.id,
              keycloakRevoked,
              reason: skippedForSibling ? 'sibling_active' : input.reason,
            },
      );
      await span.success();
    } catch (error) {
      this.options.logger.warn('Could not record delegation audit event', {
        chainId: input.row.chainId,
        error: error instanceof Error ? error.name : 'failed',
      });
    }

    let sessionTitle: string | undefined;
    if (this.options.getSessionTitle) {
      try {
        sessionTitle = await this.options.getSessionTitle(
          input.row.rootSessionId,
        );
      } catch {
        sessionTitle = undefined;
      }
    }

    const link = `${this.options.notificationLinkPath}/${encodeURIComponent(
      input.row.rootSessionId,
    )}`;
    await this.options.notifier.notifyDelegationExpired({
      ownerRef: input.row.ownerRef,
      sessionId: input.row.rootSessionId,
      chainId: input.row.chainId,
      ...(sessionTitle ? { sessionTitle } : {}),
      link,
    });
  }
}
