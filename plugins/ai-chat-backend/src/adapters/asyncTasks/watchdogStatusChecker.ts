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

import {
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { CallContext } from '@kwkevinchan/ai-chat-harness';
import type { AsyncTaskStatusCheckResult } from '../../application';
import type { AsyncTaskWatch } from '../../application/ports';
import type { Principal } from '../../domain';

type ListableActions = {
  list(options: { credentials: any }): Promise<any>;
};

function extractStringIds(
  raw: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  const ids: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') {
      ids[key] = value;
      count += 1;
    }
  }
  return count > 0 ? ids : undefined;
}

/**
 * Per-tick cache for `actions.list` scoped strictly to the watchdog's active
 * service credentials object. User requests never share or populate this cache.
 */
export interface ServiceActionsListCache<TActions extends ListableActions> {
  actions: TActions;
  setActiveCredentials(credentials: unknown): void;
  clear(): void;
}

export function createServiceActionsListCache<TActions extends ListableActions>(
  actions: TActions,
): ServiceActionsListCache<TActions> {
  let activeCredentials: unknown;
  let cachedList: Promise<any> | undefined;

  const wrapped = new Proxy(actions, {
    get(target, prop, receiver) {
      if (prop === 'list') {
        return (options: { credentials: unknown }) => {
          if (
            activeCredentials !== undefined &&
            options.credentials === activeCredentials
          ) {
            if (!cachedList) {
              const pending = target.list(options);
              cachedList = pending;
              pending.catch(() => {
                if (cachedList === pending) {
                  cachedList = undefined;
                }
              });
            }
            return cachedList;
          }
          return target.list(options);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return {
    actions: wrapped,
    setActiveCredentials(credentials: unknown) {
      if (credentials !== activeCredentials) {
        activeCredentials = credentials;
        cachedList = undefined;
      }
    },
    clear() {
      activeCredentials = undefined;
      cachedList = undefined;
    },
  };
}

/**
 * Builds the watchdog status-checking callback wired to the plugin's own
 * service credentials. Only the refreshed `status` and plain-string `ids`
 * (e.g. a new `runId` after Temporal continue-as-new) are returned; payload
 * fields (`summary`, `error`, `awaited`, `artifacts`, `detailUrl`, etc.) are
 * discarded here.
 */
export function createWatchdogStatusChecker(deps: {
  getOwnServiceCredentials: () => Promise<unknown>;
  refresh: (args: {
    snapshot: AsyncTaskSnapshot;
    ctx: CallContext;
    signal: AbortSignal;
  }) => Promise<AsyncTaskSnapshot | undefined>;
  actionsListCache?: Pick<
    ServiceActionsListCache<ListableActions>,
    'setActiveCredentials' | 'clear'
  >;
}): {
  beginTick(): void;
  checkStatus(
    watch: AsyncTaskWatch,
    signal: AbortSignal,
  ): Promise<AsyncTaskStatusCheckResult | undefined>;
} {
  let tickCredentials: Promise<unknown> | undefined;

  return {
    beginTick() {
      tickCredentials = undefined;
      deps.actionsListCache?.clear();
    },
    async checkStatus(
      watch: AsyncTaskWatch,
      signal: AbortSignal,
    ): Promise<AsyncTaskStatusCheckResult | undefined> {
      if (!tickCredentials) {
        tickCredentials = deps.getOwnServiceCredentials();
      }
      const credentials = await tickCredentials;
      deps.actionsListCache?.setActiveCredentials(credentials);

      const principal: Principal = {
        userRef: watch.ownerRef,
        ownershipRefs: [watch.ownerRef],
        credentials,
      };
      const ctx: CallContext = {
        sessionId: watch.sessionId,
        runId: 'async-task-watchdog',
        principal,
      };
      const refreshed = await deps.refresh({
        snapshot: {
          version: ASYNC_TASK_CONTRACT_VERSION,
          kind: ASYNC_TASK_KIND,
          sourceId: watch.sourceId,
          sessionId: watch.sessionId,
          taskId: watch.taskId,
          status: 'working',
          ids: watch.ids,
          ...(watch.ids.workflowId && { workflowId: watch.ids.workflowId }),
          ...(watch.ids.runId && { runId: watch.ids.runId }),
          ...(watch.ids.namespace && { namespace: watch.ids.namespace }),
          createdAt: watch.dispatchedAt,
        },
        ctx,
        signal,
      });
      if (!refreshed) return undefined;
      // Keep only status and plain-string identifiers; drop summary, error,
      // awaited, artifacts, detailUrl, and any other payload fields.
      const ids = extractStringIds(refreshed.ids);
      return {
        status: refreshed.status,
        ...(ids !== undefined && { ids }),
      };
    },
  };
}
