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

import type { AsyncTaskSignal } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { createContext, useContext, type ReactNode } from 'react';

/**
 * Subscription source that delivers terminal async-task completion events from
 * the host app (for example, Backstage Signals) to `AsyncTaskResult` cards so
 * they refresh immediately instead of waiting for the next poll.
 *
 * @public
 */
export interface AsyncTaskSignalSource {
  /** Subscribes to terminal async-task events and returns an unsubscribe function. */
  subscribe(listener: (event: AsyncTaskSignal) => void): () => void;
}

/**
 * Context carrying an optional {@link AsyncTaskSignalSource}. When `undefined`,
 * `AsyncTaskResult` falls back to its built-in polling timer.
 *
 * @public
 */
export const AsyncTaskSignalsContext = createContext<
  AsyncTaskSignalSource | undefined
>(undefined);

/**
 * Provides an {@link AsyncTaskSignalSource} to descendant `AsyncTaskResult`
 * cards.
 *
 * @public
 */
export function AsyncTaskSignalsProvider(props: {
  value: AsyncTaskSignalSource | undefined;
  children: ReactNode;
}): JSX.Element {
  return (
    <AsyncTaskSignalsContext.Provider value={props.value}>
      {props.children}
    </AsyncTaskSignalsContext.Provider>
  );
}

/**
 * Returns the nearest {@link AsyncTaskSignalSource}, or `undefined` when no
 * provider is mounted.
 *
 * @public
 */
export function useAsyncTaskSignals(): AsyncTaskSignalSource | undefined {
  return useContext(AsyncTaskSignalsContext);
}
