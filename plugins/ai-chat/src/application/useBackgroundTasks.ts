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

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BackgroundTaskItem,
  BackgroundTaskList,
  BackgroundTaskStatus,
  ChatInputConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { UiText } from '../domain/uiText';
import {
  startDelegationAuthorization,
  subscribeDelegationAuthResult,
} from './delegationAuthPopup';
import { describeError } from './describeError';
import { authFailedText } from './useDelegations';

/** How often the badge is read while the view is closed. */
const CLOSED_POLL_MS = 15_000;
/** How often the list is read while the view is open. */
const OPEN_POLL_MS = 5_000;
const OPEN_LIMIT = 100;

export type BackgroundTaskFilter = BackgroundTaskStatus | 'all';

/** Which row an action is on. */
export function backgroundTaskKey(item: BackgroundTaskItem): string {
  return `${item.kind}:${item.sessionId}:${item.id}`;
}

export interface BackgroundTasksState {
  /** Whether the entry to the view is shown. */
  supported: boolean;
  open: boolean;
  openView(): void;
  close(): void;
  list?: BackgroundTaskList;
  filter: BackgroundTaskFilter;
  setFilter(filter: BackgroundTaskFilter): void;
  loading: boolean;
  error?: UiText;
  /** The row that an action runs on. */
  busyKey?: string;
  refresh(): Promise<void>;
  authorize(item: BackgroundTaskItem): Promise<void>;
  discard(item: BackgroundTaskItem): Promise<void>;
  decideStep(
    item: BackgroundTaskItem,
    decision: 'approve' | 'reject',
  ): Promise<void>;
  stop(item: BackgroundTaskItem): Promise<void>;
  refreshTask(item: BackgroundTaskItem): Promise<void>;
  reauthTask(item: BackgroundTaskItem): Promise<void>;
}

/**
 * The background tasks of the user across their conversations: the counts of
 * the badge, the list of the view and its actions. The actions use the routes
 * of the conversation that a task belongs to.
 */
export function useBackgroundTasks(options: {
  api: AiChatApi;
  inputConfig?: ChatInputConfig;
  /** False while the place that shows the entry is not visible. */
  active?: boolean;
}): BackgroundTasksState {
  const { api, inputConfig, active = true } = options;
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<BackgroundTaskFilter>('all');
  const [list, setList] = useState<BackgroundTaskList>();
  const [hasRecords, setHasRecords] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiText>();
  const [busyKey, setBusyKey] = useState<string>();
  const requestRef = useRef(0);

  const enabled = Boolean(
    inputConfig?.delegation?.enabled || inputConfig?.asyncTasks?.enabled,
  );
  const supported = Boolean(api.listBackgroundTasks) && (enabled || hasRecords);

  const refresh = useCallback(async () => {
    if (!api.listBackgroundTasks) return;
    requestRef.current += 1;
    const request = requestRef.current;
    try {
      const next = await api.listBackgroundTasks(
        open ? { status: filter, limit: OPEN_LIMIT } : { limit: 1 },
      );
      if (request !== requestRef.current) return;
      setList(next);
      if (next.items.length > 0) setHasRecords(true);
      setError(undefined);
    } catch (cause) {
      // A backend without the route keeps the entry hidden; the badge keeps
      // its last counts until a read works again.
      if (request === requestRef.current && open) {
        setError(describeError(cause));
      }
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [api, filter, open]);

  // One read at once; then, while there is something to show, every few
  // seconds as long as the page is visible.
  const configured = inputConfig !== undefined;
  useEffect(() => {
    if (!active || !configured) return undefined;
    void refresh();
    return () => {
      requestRef.current += 1;
    };
  }, [active, configured, refresh]);

  useEffect(() => {
    if (!active || !supported) return undefined;
    const tick = () => {
      if (document.visibilityState !== 'hidden') void refresh();
    };
    const timer = window.setInterval(
      tick,
      open ? OPEN_POLL_MS : CLOSED_POLL_MS,
    );
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active, open, refresh, supported]);

  // A sign-in in a popup ended.
  useEffect(() => {
    if (!active) return undefined;
    return subscribeDelegationAuthResult(result => {
      void refresh().then(() => {
        if (result.status === 'error') {
          setError(authFailedText(result.error ?? 'unknown'));
        }
      });
    });
  }, [active, refresh]);

  const openView = useCallback(() => {
    setFilter('all');
    setError(undefined);
    // The read of the badge holds one item only.
    setList(current => current && { ...current, items: [] });
    setLoading(true);
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const changeFilter = useCallback(
    (next: BackgroundTaskFilter) => {
      // Nothing reads again for the same filter, so the list must stay.
      if (next === filter) return;
      setLoading(true);
      setList(current => current && { ...current, items: [] });
      setFilter(next);
    },
    [filter],
  );

  /** Runs an action on a row, then reads the list again. */
  const act = useCallback(
    async (item: BackgroundTaskItem, action: () => Promise<unknown>) => {
      setBusyKey(backgroundTaskKey(item));
      setError(undefined);
      try {
        await action();
        await refresh();
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setBusyKey(undefined);
      }
    },
    [refresh],
  );

  return {
    supported,
    open,
    openView,
    close,
    list,
    filter,
    setFilter: changeFilter,
    loading,
    error,
    busyKey,
    refresh,
    authorize: item =>
      act(item, async () => {
        // Without a way back, the sign-in returns to the conversation of the
        // plan, which tells this page and closes the popup.
        const response = await api.authorizeDelegationDraft?.(
          item.sessionId,
          item.id,
        );
        if (response) {
          startDelegationAuthorization(response.authorizationUrl);
        }
      }),
    discard: item =>
      act(item, async () =>
        api.rejectDelegationDraft?.(item.sessionId, item.id),
      ),
    decideStep: (item, decision) =>
      act(item, async () => {
        if (item.kind !== 'delegation') return;
        const { stepId, inputHash } = item.delegation.waitingForApproval ?? {};
        if (!stepId) return;
        await api.approveDelegationStep?.(item.sessionId, item.id, {
          stepId,
          decision,
          ...(inputHash ? { inputHash } : {}),
        });
      }),
    stop: item =>
      act(item, async () => api.stopDelegation?.(item.sessionId, item.id)),
    refreshTask: item =>
      act(item, async () => api.getAsyncTask?.(item.sessionId, item.id)),
    reauthTask: item =>
      act(item, async () => api.reauthAsyncTask(item.sessionId, item.id)),
  };
}
