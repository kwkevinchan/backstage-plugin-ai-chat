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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useExternalStoreRuntime,
  useRemoteThreadListRuntime,
  type ThreadMessage,
} from '@assistant-ui/react';
import type { AiChatApi } from '../../api';
import { describeError, errorNameOf } from '../../application/describeError';
import { createThreadListAdapter } from './threadListAdapter';
import { useSessionListPaging } from './useSessionListPaging';

const SEARCH_DEBOUNCE_MS = 250;
const EMPTY_MESSAGES: readonly ThreadMessage[] = [];
const NOOP_ON_NEW = async () => {};
const ACTIVE_DELEGATION_ARCHIVE_OR_DELETE_ERROR =
  'This conversation still has an active background delegation. Stop it or wait for it to finish before archiving or deleting.';

/**
 * Minimal thread runtime hosted by `useRemoteThreadListRuntime`. The active
 * conversation renders its own `SessionView` with `useSessionRuntime`.
 */
function usePlaceholderThreadRuntime() {
  return useExternalStoreRuntime({
    messages: EMPTY_MESSAGES,
    onNew: NOOP_ON_NEW,
  });
}

/**
 * The session list as a thread list of assistant-ui, with its search, paging
 * and errors. The host gives `runtime` to its provider and `sidebar` to
 * `ThreadListSidebar`, and sets `reloadRef` to what reads the list again.
 */
export function useSessionThreadList(options: {
  api: AiChatApi;
  /** Lists only the sessions of this entity. */
  entityRef?: string;
  /** The session that is open. */
  openId?: string;
  onOpen(sessionId: string): void;
  onArchived?(sessionId: string): void;
  onDeleted?(sessionId: string): void;
}) {
  const { api, entityRef, openId, onOpen } = options;
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const reloadRef = useRef<(() => void) | undefined>();

  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return undefined;
    }
    const timer = setTimeout(
      () => setDebouncedSearch(trimmed),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [search]);

  const clearActionError = useCallback(() => {
    setActionError(undefined);
  }, []);

  const reportActionError = useCallback((error: unknown) => {
    if (errorNameOf(error) === 'DelegationAlreadyActive') {
      setActionError(ACTIVE_DELEGATION_ARCHIVE_OR_DELETE_ERROR);
      return;
    }
    setActionError(describeError(error));
  }, []);

  const paging = useSessionListPaging(
    `${entityRef ?? ''}\n${debouncedSearch}\n${showArchived}`,
  );
  const { getPageCount, onListed } = paging;

  const adapter = useMemo(
    () =>
      createThreadListAdapter({
        api,
        entityRef,
        query: debouncedSearch,
        includeArchived: showArchived,
        getPageCount,
        getOpenSessionId: () => optionsRef.current.openId || undefined,
        onListed,
        onActionStart: clearActionError,
        onActionSuccess: clearActionError,
        onActionError: reportActionError,
        onCustomUpdated: () => reloadRef.current?.(),
        onArchived: id => optionsRef.current.onArchived?.(id),
        onDeleted: id => optionsRef.current.onDeleted?.(id),
      }),
    [
      api,
      entityRef,
      debouncedSearch,
      showArchived,
      getPageCount,
      onListed,
      clearActionError,
      reportActionError,
    ],
  );

  const onThreadIdChange = useCallback(
    (nextId: string | undefined) => {
      // Archive stays on the current URL and delete navigates in `onDeleted`,
      // so `undefined` from assistant-ui never triggers navigation.
      if (!nextId || nextId === openId) return;
      onOpen(nextId);
    },
    [onOpen, openId],
  );

  const runtime = useRemoteThreadListRuntime({
    adapter,
    threadId: openId || undefined,
    onThreadIdChange,
    runtimeHook: usePlaceholderThreadRuntime,
  });

  const unarchive = useCallback(
    async (sessionId: string) => {
      clearActionError();
      try {
        await api.updateSession(sessionId, { archived: false });
        reloadRef.current?.();
      } catch (error) {
        reportActionError(error);
      }
    },
    [api, clearActionError, reportActionError],
  );

  return {
    runtime,
    reloadRef,
    sidebar: {
      search,
      onSearchChange: setSearch,
      showArchived,
      onShowArchivedChange: setShowArchived,
      actionError,
      onClearError: clearActionError,
      onUnarchive: unarchive,
      hasMore: paging.hasMore,
      onLoadMore: () => paging.loadMore(reloadRef.current),
    },
  };
}

export type SessionThreadList = ReturnType<typeof useSessionThreadList>;
