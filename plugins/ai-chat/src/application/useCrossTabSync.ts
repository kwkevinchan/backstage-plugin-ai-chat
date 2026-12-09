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

import { type MutableRefObject, useEffect, useRef } from 'react';

export interface UseCrossTabSyncOptions {
  shared: boolean;
  liveActivity: 'running' | 'waiting_approval' | undefined;
  mounted: MutableRefObject<boolean>;
  openedRunning: MutableRefObject<boolean>;
  refreshQueueRef: MutableRefObject<() => Promise<void>>;
  getChatStatus: () => string;
  resumeStream: () => Promise<void>;
  reload: () => Promise<void>;
}

/**
 * Keeps a session view in sync with changes made in other browser tabs or
 * observed via the session list's live activity indicator.
 */
export function useCrossTabSync(options: UseCrossTabSyncOptions) {
  const {
    shared,
    liveActivity,
    mounted,
    openedRunning,
    refreshQueueRef,
    reload,
  } = options;
  const callbacksRef = useRef({
    getChatStatus: options.getChatStatus,
    resumeStream: options.resumeStream,
  });
  callbacksRef.current = {
    getChatStatus: options.getChatStatus,
    resumeStream: options.resumeStream,
  };

  // Another tab may have changed the queue.
  useEffect(() => {
    if (shared) return undefined;
    const onFocus = () => refreshQueueRef.current();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshQueueRef, shared]);

  // The list says this session's run changed, and this view is not already
  // on its stream. The first value is the run we opened on: `useChat` follows
  // that one itself.
  const sawActivity = useRef(false);
  const activityBefore = useRef(liveActivity);
  useEffect(() => {
    const before = activityBefore.current;
    activityBefore.current = liveActivity;
    if (!sawActivity.current) {
      sawActivity.current = true;
      if (liveActivity !== undefined) openedRunning.current = false;
      return;
    }
    const current = callbacksRef.current.getChatStatus();
    const becameRunning = liveActivity === 'running' && before !== 'running';
    if (liveActivity === 'waiting_approval') openedRunning.current = false;
    if (current === 'streaming' || current === 'submitted') {
      if (becameRunning) openedRunning.current = false;
      return;
    }
    if (becameRunning) {
      if (openedRunning.current) {
        openedRunning.current = false;
        return;
      }
      void (async () => {
        await reload();
        if (!mounted.current) return;
        try {
          await callbacksRef.current.resumeStream();
        } finally {
          if (mounted.current) await reload();
        }
      })();
      return;
    }
    if (
      (before === 'running' || before === 'waiting_approval') &&
      liveActivity === undefined
    ) {
      openedRunning.current = false;
      void reload();
    }
  }, [liveActivity, mounted, openedRunning, reload]);
}
