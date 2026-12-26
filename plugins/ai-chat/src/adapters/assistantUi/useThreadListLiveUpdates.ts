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
import { useAui, useAuiState } from '@assistant-ui/react';
import { useApiHolder } from '@backstage/core-plugin-api';
import { ResponseError } from '@backstage/errors';
import {
  getOptionalSignalApi,
  subscribeOptionalSignal,
  type SessionSignalActivity,
} from '../../application/signals';
import {
  readThreadCustom,
  type SessionListActivity,
} from './threadListAdapter';

const ACTIVE_POLL_MS = 3_000;
const FALLBACK_POLL_MS = 15_000;
const TITLE_FOLLOWUP_POLL_MS = 2_000;
/** The longest pause of the polling after the list could not be read. */
const MAX_BACKOFF_MS = 5 * 60_000;

/**
 * How long to leave the list alone after it could not be read `failures`
 * times in a row: the interval doubled each time, and at least the
 * `Retry-After` of a 429, up to `MAX_BACKOFF_MS`.
 */
function backoffMs(
  error: unknown,
  failures: number,
  intervalMs: number,
): number {
  let wait = intervalMs * 2 ** Math.min(failures, 10);
  if (error instanceof ResponseError && error.response.status === 429) {
    const seconds = Number(error.response.headers.get('Retry-After'));
    if (Number.isFinite(seconds) && seconds > 0) {
      wait = Math.max(wait, seconds * 1000);
    }
  }
  return Math.min(wait, MAX_BACKOFF_MS);
}

/**
 * Keeps the thread list of the surrounding `AssistantRuntimeProvider` fresh:
 * Backstage Signals when the app has it, polling that pauses while the tab
 * is hidden, and the "New reply" mark of sessions that finish in the
 * background. `openId` is the session shown next to the list; it gets no
 * "New reply" mark. Pass an empty string when no session is open.
 *
 * The polling backs off while the list cannot be read (401, 403, 429, or any
 * other failure), and `paused` stops it, for a screen that does not show the
 * list (the tab of the expired sessions).
 */
export function useThreadListLiveUpdates(
  openId: string,
  options: { paused?: boolean } = {},
): {
  signalActivities: Record<string, SessionSignalActivity>;
  reloadList(): void;
} {
  const aui = useAui();
  const apiHolder = useApiHolder();
  const signals = getOptionalSignalApi(apiHolder);
  const [signalsSubscribed, setSignalsSubscribed] = useState(false);
  const threadItems = useAuiState(s => s.threads.threadItems);
  const loadError = useAuiState(s => s.threads.loadError);
  const isLoading = useAuiState(s => s.threads.isLoading);
  const paused = options.paused === true;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // No poll before this time, after the list could not be read.
  const quietUntilRef = useRef(0);
  const failuresRef = useRef(0);
  const [signalActivities, setSignalActivities] = useState<
    Record<string, SessionSignalActivity>
  >({});
  const signalSeqRef = useRef(0);
  const signalVersionsRef = useRef<Record<string, number>>({});
  const prevActivitiesRef = useRef<Map<string, SessionListActivity>>(new Map());
  const openIdRef = useRef(openId);
  openIdRef.current = openId;

  const hasActiveSession = useMemo(
    () =>
      threadItems.some(
        item => readThreadCustom(item.custom).activity !== undefined,
      ),
    [threadItems],
  );

  // When Backstage Signals is not installed (or failed to subscribe) and a
  // non-open session transitions from active (running / waiting) to idle
  // across a list refresh, mark it "replied" so "New reply" still appears.
  // Known limitation without Signals: failed, cancelled, and expired runs also
  // transition from active to idle.
  useEffect(() => {
    if (signalsSubscribed) return;
    const prev = prevActivitiesRef.current;
    const next = new Map<string, SessionListActivity>();
    const newlyCompleted: string[] = [];
    for (const item of threadItems) {
      const id = item.remoteId ?? item.id;
      const activity = readThreadCustom(item.custom).activity;
      if (activity !== undefined) {
        next.set(id, activity);
      } else if (prev.has(id) && id !== openIdRef.current) {
        newlyCompleted.push(id);
      }
    }
    prevActivitiesRef.current = next;
    if (newlyCompleted.length > 0) {
      setSignalActivities(current => {
        let changed = false;
        const updated = { ...current };
        for (const id of newlyCompleted) {
          if (updated[id] !== 'idle' && updated[id] !== 'replied') {
            updated[id] = 'replied';
            changed = true;
          }
        }
        return changed ? updated : current;
      });
    }
  }, [signalsSubscribed, threadItems]);

  const reloadList = useCallback(() => {
    const seqAtStart = signalSeqRef.current;
    void aui.threads.reload().then(() => {
      setSignalActivities(current => {
        const next: Record<string, SessionSignalActivity> = {};
        let changed = false;
        for (const [id, activity] of Object.entries(current)) {
          const version = signalVersionsRef.current[id] ?? 0;
          if (activity === 'replied' || version > seqAtStart) {
            next[id] = activity;
          } else {
            changed = true;
          }
        }
        return changed ? next : current;
      });
    });
  }, [aui]);

  // Clear the "New reply" badge once the user opens that conversation.
  useEffect(() => {
    if (!openId) return;
    setSignalActivities(current => {
      if (current[openId] !== 'replied') return current;
      const { [openId]: _cleared, ...rest } = current;
      return rest;
    });
  }, [openId]);

  // Subscribe to Backstage Signals when available for immediate status updates.
  useEffect(() => {
    const followupTimers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = subscribeOptionalSignal(signals, event => {
      signalSeqRef.current += 1;
      signalVersionsRef.current[event.sessionId] = signalSeqRef.current;
      setSignalActivities(current => {
        if (
          event.activity === 'replied' &&
          event.sessionId === openIdRef.current
        ) {
          if (!(event.sessionId in current)) return current;
          const { [event.sessionId]: _cleared, ...rest } = current;
          return rest;
        }
        return { ...current, [event.sessionId]: event.activity };
      });
      if (event.activity === 'replied' || event.activity === 'idle') {
        reloadList();
      }
      if (event.activity === 'replied') {
        // Auto-title is written after the replied notification; follow up once
        // so the generated title appears without waiting for the next poll.
        const timer = setTimeout(() => {
          followupTimers.delete(timer);
          reloadList();
        }, TITLE_FOLLOWUP_POLL_MS);
        followupTimers.add(timer);
      }
    });
    setSignalsSubscribed(unsubscribe !== undefined);
    if (!unsubscribe) return undefined;
    return () => {
      unsubscribe();
      followupTimers.forEach(timer => clearTimeout(timer));
    };
  }, [signals, reloadList]);

  // Always keep low-frequency fallback polling even when Signals is present,
  // paused while the tab is hidden. Without Signals, poll faster while any
  // session is actively running so Processing / New reply stays fresh.
  const pollIntervalMs =
    !signalsSubscribed && hasActiveSession ? ACTIVE_POLL_MS : FALLBACK_POLL_MS;
  const pollReload = useCallback(() => {
    if (pausedRef.current || Date.now() < quietUntilRef.current) return;
    reloadList();
  }, [reloadList]);

  useEffect(() => {
    if (isLoading) return;
    if (loadError === undefined || loadError === null) {
      failuresRef.current = 0;
      quietUntilRef.current = 0;
      return;
    }
    failuresRef.current += 1;
    quietUntilRef.current =
      Date.now() + backoffMs(loadError, failuresRef.current, pollIntervalMs);
  }, [isLoading, loadError, pollIntervalMs]);

  // The list is read once when the screen that shows it comes back.
  const wasPausedRef = useRef(paused);
  useEffect(() => {
    if (wasPausedRef.current && !paused) reloadList();
    wasPausedRef.current = paused;
  }, [paused, reloadList]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        if (document.visibilityState !== 'hidden') {
          pollReload();
        }
      }, pollIntervalMs);
    };
    const stop = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop();
      } else {
        pollReload();
        start();
      }
    };
    if (document.visibilityState !== 'hidden') {
      start();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pollReload, pollIntervalMs]);

  return { signalActivities, reloadList };
}
