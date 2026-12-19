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

import { createApiRef, type ApiHolder } from '@backstage/core-plugin-api';
import {
  AI_CHAT_SIGNAL_CHANNEL,
  parseAsyncTaskSignal,
  SESSION_SIGNAL_ACTIVITIES,
  type AsyncTaskSignal,
  type AsyncTaskTerminalStatus,
  type SessionActivitySignal,
  type SessionSignalActivity,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AsyncTaskSignalSource } from '@kwkevinchan/backstage-plugin-ai-chat-react';

export {
  AI_CHAT_SIGNAL_CHANNEL,
  parseAsyncTaskSignal,
  type AsyncTaskSignal,
  type AsyncTaskTerminalStatus,
  type SessionActivitySignal,
  type SessionSignalActivity,
};

/**
 * Subset of Backstage's `SignalApi` (`@backstage/plugin-signals-react`) used
 * by the chat page. Looked up optionally through `useApiHolder()` so the
 * plugin works without installing the Signals frontend plugin; the page also
 * keeps low-frequency fallback polling even when Signals is present.
 */
export interface SignalApi {
  subscribe<TMessage = unknown>(
    channel: string,
    callback: (message: TMessage) => void,
  ): { unsubscribe: () => void };
}

/** Matches `signalApiRef` from `@backstage/plugin-signals-react` by API id. */
export const signalApiRef = createApiRef<SignalApi>({
  id: 'plugin.signal.service',
});

/**
 * Looks up `signalApiRef` without failing when the Signals frontend plugin is
 * absent or when resolving its factory throws. Callers fall back to polling
 * whenever this returns `undefined`.
 */
export function getOptionalSignalApi(
  apiHolder: Pick<ApiHolder, 'get'>,
): SignalApi | undefined {
  try {
    return apiHolder.get(signalApiRef);
  } catch {
    return undefined;
  }
}

/**
 * Subscribes to the AI chat Signals channel and filters malformed payloads.
 * Returns `undefined` when Signals is absent or subscribing throws synchronously
 * so callers can keep polling fallback active.
 */
export function subscribeOptionalSignal(
  signals: SignalApi | undefined,
  onEvent: (event: SessionActivitySignal) => void,
): (() => void) | undefined {
  if (!signals) return undefined;
  try {
    const subscription = signals.subscribe(AI_CHAT_SIGNAL_CHANNEL, message => {
      const event = parseSessionActivitySignal(message);
      if (event) onEvent(event);
    });
    return () => {
      try {
        subscription.unsubscribe();
      } catch {
        // Ignore teardown errors from an unavailable Signals transport.
      }
    };
  } catch {
    return undefined;
  }
}

/**
 * Subscribes to terminal async-task events on the AI chat Signals channel and
 * ignores session-activity or malformed payloads. Returns `undefined` when
 * Signals is absent or subscribing throws synchronously.
 */
export function subscribeOptionalAsyncTaskSignal(
  signals: SignalApi | undefined,
  onEvent: (event: AsyncTaskSignal) => void,
): (() => void) | undefined {
  if (!signals) return undefined;
  try {
    const subscription = signals.subscribe(AI_CHAT_SIGNAL_CHANNEL, message => {
      const event = parseAsyncTaskSignal(message);
      if (event) onEvent(event);
    });
    return () => {
      try {
        subscription.unsubscribe();
      } catch {
        // Ignore teardown errors from an unavailable Signals transport.
      }
    };
  } catch {
    return undefined;
  }
}

/**
 * Wraps an optional Backstage `SignalApi` into an `AsyncTaskSignalSource` for
 * `AsyncTaskSignalsProvider`. Returns `undefined` when Signals is absent so
 * cards stay on their default polling schedule.
 */
export function createAsyncTaskSignalSource(
  signals: SignalApi | undefined,
): AsyncTaskSignalSource | undefined {
  if (!signals) return undefined;
  return {
    subscribe(listener) {
      return (
        subscribeOptionalAsyncTaskSignal(signals, listener) ?? (() => undefined)
      );
    },
  };
}

const ACTIVITIES = new Set<string>(SESSION_SIGNAL_ACTIVITIES);

/** Validates an incoming Signals payload; returns `undefined` when malformed. */
export function parseSessionActivitySignal(
  message: unknown,
): SessionActivitySignal | undefined {
  if (!message || typeof message !== 'object') return undefined;
  const record = message as Record<string, unknown>;
  if (typeof record.sessionId !== 'string' || !record.sessionId) {
    return undefined;
  }
  if (typeof record.activity !== 'string' || !ACTIVITIES.has(record.activity)) {
    return undefined;
  }
  return {
    sessionId: record.sessionId,
    activity: record.activity as SessionSignalActivity,
  };
}
