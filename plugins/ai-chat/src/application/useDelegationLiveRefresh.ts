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

import { useEffect, useRef } from 'react';
import type { ChatDelegationStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** How often an in-progress delegation chain is refreshed. */
export const DELEGATION_LIVE_REFRESH_MS = 5000;

const LIVE_DELEGATION_STATUSES = new Set<ChatDelegationStatus>([
  'queued',
  'active',
  'reporting',
]);

export interface UseDelegationLiveRefreshOptions {
  /** When false, no timer and no visibility listener are installed. */
  enabled: boolean;
  sessionId: string;
  chains: readonly { status: ChatDelegationStatus }[];
  /** Loads drafts, pending actions, and chains together. */
  refresh: () => Promise<void> | void;
  /**
   * Poll interval. Defaults to {@link DELEGATION_LIVE_REFRESH_MS}.
   * Tests pass a shorter value.
   */
  intervalMs?: number;
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

/**
 * Refreshes delegation state while any chain is queued, active, or reporting.
 *
 * Delegated sub-sessions create pending actions in the background. The main
 * conversation can stay idle the whole time, so the session load effect never
 * re-runs. Polling fills that gap and stops as soon as the latest chains are
 * all terminal. The tab being hidden pauses requests; becoming visible again
 * refreshes once and resumes the interval.
 */
export function useDelegationLiveRefresh(
  options: UseDelegationLiveRefreshOptions,
): void {
  const {
    enabled,
    sessionId,
    chains,
    refresh,
    intervalMs = DELEGATION_LIVE_REFRESH_MS,
  } = options;
  const active =
    enabled && chains.some(chain => LIVE_DELEGATION_STATUSES.has(chain.status));
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined;

    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const run = () => {
      if (disposed || pageHidden() || inFlight) return;
      inFlight = true;
      void Promise.resolve()
        .then(() => {
          if (disposed) return undefined;
          return refreshRef.current();
        })
        .catch(() => {
          // Keep polling after a failed snapshot. The next tick tries again.
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const stop = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };

    const start = () => {
      if (timer !== undefined || disposed) return;
      timer = setInterval(run, intervalMs);
    };

    const onVisibility = () => {
      if (disposed) return;
      if (pageHidden()) {
        stop();
        return;
      }
      run();
      start();
    };

    if (!pageHidden()) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, sessionId, intervalMs]);
}
