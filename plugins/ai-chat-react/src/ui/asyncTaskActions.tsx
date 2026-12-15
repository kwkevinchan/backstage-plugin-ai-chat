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

import { createContext, useContext, type ReactNode } from 'react';

/**
 * What the chat host can do for a task card. The react package does not call
 * the chat backend itself for these actions: the host provides them.
 *
 * @public
 */
export interface AsyncTaskActions {
  /** True when the backend exchanges an identity-provider token. */
  tokenExchangeEnabled: boolean;
  /**
   * The signed-in user, when the host knows it. The sign-in button stays
   * hidden when the task names a different requester.
   */
  viewerRef?: string;
  /** Asks the backend to send a fresh ticket to the task. */
  reauth?(sessionId: string, taskId: string): Promise<void>;
}

const EMPTY_ACTIONS: AsyncTaskActions = { tokenExchangeEnabled: false };

/**
 * Actions for an async task card. The default hides the sign-in button.
 *
 * @public
 */
export const AsyncTaskActionsContext =
  createContext<AsyncTaskActions>(EMPTY_ACTIONS);

/** @public */
export function AsyncTaskActionsProvider(props: {
  value: AsyncTaskActions;
  children: ReactNode;
}): JSX.Element {
  return (
    <AsyncTaskActionsContext.Provider value={props.value}>
      {props.children}
    </AsyncTaskActionsContext.Provider>
  );
}

/** The actions the nearest provider set, or the empty default. @public */
export function useAsyncTaskActions(): AsyncTaskActions {
  return useContext(AsyncTaskActionsContext);
}
