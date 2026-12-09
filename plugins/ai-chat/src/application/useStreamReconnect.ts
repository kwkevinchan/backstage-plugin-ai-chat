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

import { type MutableRefObject, useCallback, useEffect, useRef } from 'react';
import {
  MAX_STREAM_RECONNECTS,
  RECONNECT_FIRST_WAIT_MS,
  RECONNECT_MAX_WAIT_MS,
} from './sessionChatHelpers';

export interface UseStreamReconnectOptions {
  mounted: MutableRefObject<boolean>;
  getChatStatus: () => string;
  resumeStream: () => Promise<void>;
  clearFailure: () => void;
}

/**
 * Exponential-backoff SSE reconnect scheduler for a dropped stream while a run
 * is still active. Clears pending timers on unmount or explicit stop.
 */
export function useStreamReconnect(options: UseStreamReconnectOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  /** The tries to join the stream of a run again since the connection dropped. */
  const reconnects = useRef(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();

  const stopReconnecting = useCallback(() => {
    clearTimeout(reconnectTimer.current);
    reconnectTimer.current = undefined;
    reconnects.current = 0;
  }, []);

  const resetReconnectCount = useCallback(() => {
    reconnects.current = 0;
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(reconnectTimer.current);
    };
  }, []);

  /**
   * The connection dropped while the run was still running (a network change,
   * a laptop that slept, a proxy that cut a long connection). After a wait
   * that doubles each time, the page joins the stream again: the backend
   * replays the whole run, and the page shows it without repeating. After
   * `MAX_STREAM_RECONNECTS` tries the error stays on the screen, with what is
   * stored; a new message, a decision or a stop starts a new count.
   */
  const scheduleReconnect = useCallback(() => {
    if (reconnectTimer.current !== undefined) return;
    if (reconnects.current >= MAX_STREAM_RECONNECTS) return;
    const wait = Math.min(
      RECONNECT_FIRST_WAIT_MS * 2 ** reconnects.current,
      RECONNECT_MAX_WAIT_MS,
    );
    reconnects.current += 1;
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = undefined;
      const { mounted, getChatStatus, resumeStream, clearFailure } =
        optionsRef.current;
      if (!mounted.current) return;
      const current = getChatStatus();
      // Something else joined the stream or sent a request in the meantime.
      if (current === 'streaming' || current === 'submitted') return;
      // The error of the dropped connection is old news once we try again; a
      // try that fails sets it again.
      clearFailure();
      resumeStream().then(
        () => undefined,
        () => undefined,
      );
    }, wait);
  }, []);

  return {
    stopReconnecting,
    resetReconnectCount,
    scheduleReconnect,
  };
}
