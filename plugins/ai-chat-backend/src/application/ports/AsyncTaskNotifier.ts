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

import type { AsyncTaskTerminalStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/**
 * Facts about an async task that reached a terminal status. Contains only the
 * session identity, its title, the terminal status, and the link to the
 * session — never workflow output, summary, error text, or artifacts.
 */
export type AsyncTaskNotice = {
  ownerRef: string;
  sessionId: string;
  sessionTitle?: string;
  status: AsyncTaskTerminalStatus;
  /** The path of the session in the app, such as `/ai-chat/<session id>`. */
  link: string;
};

/**
 * Sends a persistent Backstage notification to the session owner when an async
 * task finishes (`completed`, `failed`, or `canceled`).
 */
export interface AsyncTaskNotifier {
  notifyAsyncTask(notice: AsyncTaskNotice): Promise<boolean | void>;
}

/** Does nothing. Used when the Notifications module is not installed. */
export class NoopAsyncTaskNotifier implements AsyncTaskNotifier {
  async notifyAsyncTask(_notice: AsyncTaskNotice): Promise<void> {}
}

/**
 * Forwards to whatever async-task notifier is installed. Starts as
 * {@link NoopAsyncTaskNotifier}.
 */
export class DelegatingAsyncTaskNotifier implements AsyncTaskNotifier {
  private inner: AsyncTaskNotifier = new NoopAsyncTaskNotifier();

  use(notifier: AsyncTaskNotifier): void {
    this.inner = notifier;
  }

  notifyAsyncTask(notice: AsyncTaskNotice): Promise<boolean | void> {
    return this.inner.notifyAsyncTask(notice);
  }
}
