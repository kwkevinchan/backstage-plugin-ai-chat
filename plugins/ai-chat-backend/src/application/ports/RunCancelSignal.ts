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

/**
 * What a listener is told.
 *
 * - `cancel`: a replica stored a stop request for `runId`. The payload of the
 *   announcement is that id and nothing else.
 * - `ready`: the listener is back after a drop. The holder of a loop should
 *   read `cancel_requested` for the runs it has, because an announcement sent
 *   while the listener was down is gone.
 */
export type RunCancelNotice =
  | { readonly type: 'cancel'; readonly runId: string }
  | { readonly type: 'ready' };

/**
 * Announces that a run was asked to stop, and hears those announcements.
 *
 * The row in the database stays the source of truth. A missed announcement
 * is found by the next heartbeat. PostgreSQL uses `LISTEN` / `NOTIFY`.
 * SQLite, and a host that does not give a signal, does nothing.
 */
export interface RunCancelSignal {
  /**
   * Tells every listener that `runId` was asked to stop. A failure is the
   * caller's to swallow: the request is already stored. After `close`, this
   * does nothing and does not throw.
   */
  notify(runId: string): Promise<void>;

  /**
   * Calls `handler` for each notice. Returns a function that stops this
   * handler. The last handler also releases what the implementation holds.
   */
  subscribe(handler: (notice: RunCancelNotice) => void): () => void;

  /**
   * Stops listening and releases the connection. Idempotent. A listener that
   * failed to start closes the same way.
   */
  close(): Promise<void>;
}

/** Does nothing. Used on SQLite and when the host gives no signal. */
export class NoopRunCancelSignal implements RunCancelSignal {
  async notify(_runId: string): Promise<void> {}

  subscribe(_handler: (notice: RunCancelNotice) => void): () => void {
    return () => {};
  }

  async close(): Promise<void> {}
}
