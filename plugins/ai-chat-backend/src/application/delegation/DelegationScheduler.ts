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
import type {
  DelegationNotifier,
  DelegationRepository,
  Logger,
} from '../ports';
import type { DelegationGrantService } from './DelegationGrantService';
import type { DelegatedRunExecutor } from './DelegatedRunExecutor';

const DEFAULT_BATCH_LIMIT = 20;

export type DelegationSchedulerDeps = {
  delegations: DelegationRepository;
  executor: Pick<
    DelegatedRunExecutor,
    'runChildDelegation' | 'runReportDelegation'
  >;
  grants: Pick<DelegationGrantService, 'revokeKeycloakIfUnshared'>;
  notifier: DelegationNotifier;
  clock: Clock;
  logger: Logger;
  maxChainsPerUser: number;
  notificationLinkPath: string;
  batchLimit?: number;
};

/**
 * Coordinates background delegation ticks: expiring queued chains past their
 * TTL (without writing `ItemLog`), promoting FIFO queued subagent chains up to
 * `maxChainsPerUser`, dispatching active child delegations, and retrying
 * pending report runs.
 */
export class DelegationScheduler {
  private readonly batchLimit: number;

  constructor(private readonly deps: DelegationSchedulerDeps) {
    this.batchLimit = deps.batchLimit ?? DEFAULT_BATCH_LIMIT;
  }

  async tick(signal?: AbortSignal): Promise<{
    expiredQueued: number;
    promoted: number;
    dispatchedChildren: number;
    dispatchedReports: number;
  }> {
    const nowIso = this.deps.clock.now().toISOString();
    let expiredQueued = 0;
    let promoted = 0;
    let dispatchedChildren = 0;
    let dispatchedReports = 0;

    // 1. Expire queued chains past expires_at (never write ItemLog).
    if (this.deps.delegations.expireQueuedChains) {
      const expired = await this.deps.delegations.expireQueuedChains(nowIso);
      expiredQueued = expired.length;
      for (const entry of expired) {
        try {
          if (entry.clearedCredentials.length > 0) {
            await this.deps.grants.revokeKeycloakIfUnshared({
              credentials: entry.clearedCredentials,
              excludeDelegationIds: entry.delegationIds,
              forceRevokeKeycloak: false,
              signal,
            });
          }
          await this.deps.notifier.notifyDelegationExpired({
            ownerRef: entry.chain.ownerRef,
            sessionId: entry.chain.rootSessionId,
            chainId: entry.chain.id,
            link: `${this.deps.notificationLinkPath.replace(
              /\/+$/,
              '',
            )}/${encodeURIComponent(entry.chain.rootSessionId)}`,
          });
        } catch (error) {
          this.deps.logger.warn(
            'Could not finish cleanup for expired queued delegation chain',
            {
              chainId: entry.chain.id,
              error: error instanceof Error ? error.message : String(error),
            },
          );
        }
      }
    }

    // 2. Promote FIFO queued subagent chains within per-user quota.
    if (this.deps.delegations.promoteQueuedChains) {
      const promotedList = await this.deps.delegations.promoteQueuedChains({
        maxChainsPerUser: this.deps.maxChainsPerUser,
        nowIso,
      });
      promoted = promotedList.length;
    }

    // 3. Dispatch runnable active delegations.
    if (this.deps.delegations.listRunnableDelegations) {
      const runnable = await this.deps.delegations.listRunnableDelegations({
        nowIso,
        limit: this.batchLimit,
      });
      for (const delegation of runnable) {
        if (signal?.aborted) break;
        const result = await this.deps.executor.runChildDelegation(
          delegation.id,
          signal,
        );
        if (result === 'started') dispatchedChildren += 1;
      }
    }

    // 4. Dispatch pending report runs (skips busy main sessions without interrupting).
    if (this.deps.delegations.listPendingReports) {
      const pending = await this.deps.delegations.listPendingReports({
        nowIso,
        limit: this.batchLimit,
      });
      for (const delegation of pending) {
        if (signal?.aborted) break;
        const result = await this.deps.executor.runReportDelegation(
          delegation.id,
          signal,
        );
        if (result === 'started') dispatchedReports += 1;
      }
    }

    return {
      expiredQueued,
      promoted,
      dispatchedChildren,
      dispatchedReports,
    };
  }

  /** Immediately retries any pending report runs waiting for `rootSessionId`'s lease. */
  async dispatchPendingReportsForSession(
    rootSessionId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.deps.delegations.listPendingReports) return;
    const nowIso = this.deps.clock.now().toISOString();
    const pending = await this.deps.delegations.listPendingReports({
      nowIso,
      limit: this.batchLimit,
      rootSessionId,
    });
    for (const delegation of pending) {
      if (signal?.aborted) break;
      await this.deps.executor.runReportDelegation(delegation.id, signal);
    }
  }

  /** Immediately promotes FIFO queued chains for `ownerRef` and dispatches them. */
  async promoteForOwner(ownerRef: string, signal?: AbortSignal): Promise<void> {
    if (!this.deps.delegations.promoteQueuedChains) return;
    const nowIso = this.deps.clock.now().toISOString();
    const promoted = await this.deps.delegations.promoteQueuedChains({
      maxChainsPerUser: this.deps.maxChainsPerUser,
      nowIso,
      ownerRef,
    });
    for (const item of promoted) {
      if (signal?.aborted) break;
      await this.deps.executor.runChildDelegation(item.delegation.id, signal);
    }
  }
}
