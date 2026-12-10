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

import { useEffect, useMemo, useRef, useState } from 'react';
import { useApiHolder } from '@backstage/core-plugin-api';
import type { AiChatApi } from '../api';
import {
  AI_CHAT_SIGNAL_CHANNEL,
  parseSessionActivitySignal,
  signalApiRef,
  type SessionSignalActivity,
} from '../adapters/signals';

export type PanelIndicatorStatus =
  | 'idle'
  | 'running'
  | 'waiting_approval'
  | 'replied';

const FALLBACK_POLL_MS = 15_000;

/**
 * Resolves the highest-priority collapsed-tab indicator from local stream
 * state, unread flag, and Backstage Signals / fallback polling activities.
 */
export function resolvePanelIndicator(input: {
  open: boolean;
  starting: boolean;
  localActivity: SessionSignalActivity | undefined;
  localUnread: boolean;
  activities: Readonly<Record<string, SessionSignalActivity>>;
}): PanelIndicatorStatus {
  const values = Object.values(input.activities);
  if (
    input.localActivity === 'waiting_approval' ||
    values.includes('waiting_approval')
  ) {
    return 'waiting_approval';
  }
  if (
    input.starting ||
    input.localActivity === 'running' ||
    values.includes('running')
  ) {
    return 'running';
  }
  if (!input.open && (input.localUnread || values.includes('replied'))) {
    return 'replied';
  }
  return 'idle';
}

/** Accessible label for the collapsed `AiChatPanel` edge tab. */
export function panelTabAriaLabel(status: PanelIndicatorStatus): string {
  switch (status) {
    case 'running':
      return 'AI Chat (running)';
    case 'waiting_approval':
      return 'AI Chat (waiting for approval)';
    case 'replied':
      return 'AI Chat (new reply)';
    case 'idle':
    default:
      return 'Open AI chat';
  }
}

/**
 * Tracks live panel activity for the collapsed edge-tab indicator using:
 * 1. Local streaming state reported by the mounted `SessionView`,
 * 2. Backstage Signals (`signalApiRef`) when installed, and
 * 3. Low-frequency fallback polling of `api.listSessions` while closed with
 *    an active session and Signals is absent.
 *
 * Unread `replied` marks clear automatically as soon as the panel opens.
 */
export function usePanelActivity(options: {
  open: boolean;
  sessionId: string | undefined;
  starting: boolean;
  api: AiChatApi;
  localActivity: SessionSignalActivity | undefined;
}): PanelIndicatorStatus {
  const { open, sessionId, starting, api, localActivity } = options;
  const apiHolder = useApiHolder();
  const signals = apiHolder.get(signalApiRef);
  const [signalActivities, setSignalActivities] = useState<
    Record<string, SessionSignalActivity>
  >({});
  const [localUnread, setLocalUnread] = useState(false);

  const openRef = useRef(open);
  openRef.current = open;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  // Record unread reply when a local run finishes while the panel is collapsed.
  useEffect(() => {
    if (localActivity === 'replied' && !openRef.current) {
      setLocalUnread(true);
    }
  }, [localActivity]);

  // Clear unread marks once the user expands the panel to read.
  useEffect(() => {
    if (!open) return;
    setLocalUnread(false);
    setSignalActivities(current => {
      let changed = false;
      const next: Record<string, SessionSignalActivity> = {};
      for (const [id, activity] of Object.entries(current)) {
        if (activity === 'replied') {
          changed = true;
        } else {
          next[id] = activity;
        }
      }
      return changed ? next : current;
    });
  }, [open]);

  // Subscribe to Backstage Signals when available.
  useEffect(() => {
    if (!signals) return undefined;
    const subscription = signals.subscribe(AI_CHAT_SIGNAL_CHANNEL, message => {
      const event = parseSessionActivitySignal(message);
      if (!event) return;
      setSignalActivities(current => {
        if (event.activity === 'idle') {
          if (!(event.sessionId in current)) return current;
          const { [event.sessionId]: _removed, ...rest } = current;
          return rest;
        }
        if (event.activity === 'replied' && openRef.current) {
          // User is already viewing the panel; clear any active status without marking unread.
          if (!(event.sessionId in current)) return current;
          const { [event.sessionId]: _removed, ...rest } = current;
          return rest;
        }
        if (current[event.sessionId] === event.activity) return current;
        return { ...current, [event.sessionId]: event.activity };
      });
    });
    return () => subscription.unsubscribe();
  }, [signals]);

  // Low-frequency polling fallback when Signals is not installed and the panel
  // is collapsed with an active conversation.
  useEffect(() => {
    if (signals || open || !sessionId) return undefined;
    let cancelled = false;
    let prevActive = false;

    const poll = async () => {
      if (
        cancelled ||
        (typeof document !== 'undefined' &&
          document.visibilityState === 'hidden')
      ) {
        return;
      }
      try {
        const list = await api.listSessions({ limit: 20 });
        if (cancelled) return;
        const match = list.find(item => item.id === sessionIdRef.current);
        const activity = match?.activity;
        if (activity === 'running' || activity === 'waiting_approval') {
          prevActive = true;
          setSignalActivities(current =>
            current[sessionId] === activity
              ? current
              : { ...current, [sessionId]: activity },
          );
        } else {
          const justFinished = prevActive;
          prevActive = false;
          setSignalActivities(current => {
            if (justFinished && !openRef.current) {
              return { ...current, [sessionId]: 'replied' };
            }
            if (!(sessionId in current) || current[sessionId] === 'replied') {
              return current;
            }
            const { [sessionId]: _removed, ...rest } = current;
            return rest;
          });
        }
      } catch {
        // Ignore transient polling failures.
      }
    };

    const timer = setInterval(() => {
      void poll();
    }, FALLBACK_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, open, sessionId, signals]);

  return useMemo(
    () =>
      resolvePanelIndicator({
        open,
        starting,
        localActivity,
        localUnread,
        activities: signalActivities,
      }),
    [localActivity, localUnread, open, signalActivities, starting],
  );
}
