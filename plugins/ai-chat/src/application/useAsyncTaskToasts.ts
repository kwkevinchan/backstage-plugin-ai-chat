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

import {
  alertApiRef,
  useApiHolder,
  type ApiHolder,
  type ApiRef,
} from '@backstage/core-plugin-api';
import { toastApiRef } from '@backstage/frontend-plugin-api';
import { useEffect, useRef } from 'react';
import {
  getOptionalSignalApi,
  subscribeOptionalAsyncTaskSignal,
  type AsyncTaskSignal,
  type AsyncTaskTerminalStatus,
} from '../adapters/signals';

const ASYNC_TASK_TOAST_TIMEOUT_MS = 8_000;

/**
 * Active hook instances in mount order. Only the leading mounted instance
 * posts toasts so mounting both `AiChatPanel` and `ChatPage` simultaneously
 * never produces duplicate toasts for the same event.
 */
const activeToastOwners = new Set<symbol>();

export type AsyncTaskToastDescriptor = {
  title: string;
  toastStatus: 'success' | 'danger' | 'info';
  alertSeverity: 'success' | 'error' | 'info';
  href: string;
  linkLabel: string;
};

const TOAST_META: Record<
  AsyncTaskTerminalStatus,
  {
    title: string;
    toastStatus: 'success' | 'danger' | 'info';
    alertSeverity: 'success' | 'error' | 'info';
  }
> = {
  completed: {
    title: 'AI chat task completed',
    toastStatus: 'success',
    alertSeverity: 'success',
  },
  failed: {
    title: 'AI chat task failed',
    toastStatus: 'danger',
    alertSeverity: 'error',
  },
  canceled: {
    title: 'AI chat task canceled',
    toastStatus: 'info',
    alertSeverity: 'info',
  },
};

/** Builds the toast content and target session path for one terminal task signal. */
export function asyncTaskToastOf(
  event: AsyncTaskSignal,
  chatRootPath: string,
): AsyncTaskToastDescriptor {
  const base = chatRootPath.replace(/\/+$/, '');
  const href = `${base}/${encodeURIComponent(event.sessionId)}`;
  return {
    ...TOAST_META[event.status],
    href,
    linkLabel: 'Open conversation',
  };
}

function getOptionalApi<T>(
  apiHolder: Pick<ApiHolder, 'get'>,
  ref: ApiRef<T>,
): T | undefined {
  try {
    return apiHolder.get(ref);
  } catch {
    return undefined;
  }
}

/**
 * Subscribes to terminal async-task Signals and posts a toast with a link to
 * open the originating conversation. Prefers Backstage's `toastApiRef` (which
 * renders clickable links on the new frontend system and delegates to
 * `alertApiRef` on legacy apps), falling back directly to `alertApiRef` when
 * `toastApiRef` is absent.
 */
export function useAsyncTaskToasts(chatRootPath: string): void {
  const apiHolder = useApiHolder();
  const signals = getOptionalSignalApi(apiHolder);
  const chatRootPathRef = useRef(chatRootPath);
  chatRootPathRef.current = chatRootPath;
  const apiHolderRef = useRef(apiHolder);
  apiHolderRef.current = apiHolder;

  useEffect(() => {
    const owner = Symbol('async-task-toast-owner');
    activeToastOwners.add(owner);
    const unsubscribe = subscribeOptionalAsyncTaskSignal(signals, event => {
      if (activeToastOwners.values().next().value !== owner) {
        return;
      }
      const descriptor = asyncTaskToastOf(event, chatRootPathRef.current);
      const toastApi = getOptionalApi(apiHolderRef.current, toastApiRef);
      if (toastApi) {
        toastApi.post({
          title: descriptor.title,
          status: descriptor.toastStatus,
          timeout: ASYNC_TASK_TOAST_TIMEOUT_MS,
          links: [{ label: descriptor.linkLabel, href: descriptor.href }],
        });
        return;
      }
      const alertApi = getOptionalApi(apiHolderRef.current, alertApiRef);
      alertApi?.post({
        message: descriptor.title,
        severity: descriptor.alertSeverity,
        display: 'transient',
      });
    });
    return () => {
      activeToastOwners.delete(owner);
      unsubscribe?.();
    };
  }, [signals]);
}
