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
 * Facts about a run that ended as `expired`: its lease expired (H-04) or the
 * backend shut down (H-11). Contains only the session identity, its title and
 * the link to it, never message or tool content.
 */
export type ExpiredRunNotice = {
  ownerRef: string;
  sessionId: string;
  sessionTitle?: string;
  /** The language of the app when the owner last sent a message, when known. */
  language?: string;
  /** The path of the session in the app, such as `/ai-chat/<session id>`. */
  link: string;
};

/**
 * Tells the owner of a session when a run ended as `expired` (H-04a), so
 * they know to open the session and send again even when the page was not
 * open.
 */
export interface ExpiredRunNotifier {
  /**
   * Sends the notice. Returning `false` reports that delivery failed after the
   * notifier handled the error itself; `true` or `undefined` means sent.
   */
  notifyExpired(notice: ExpiredRunNotice): Promise<boolean | void>;
}

/** Does nothing. Used when the Notifications module is not installed. */
export class NoopExpiredRunNotifier implements ExpiredRunNotifier {
  async notifyExpired(_notice: ExpiredRunNotice): Promise<void> {}
}

/**
 * Forwards to whatever expired-run notifier is installed. Starts as
 * {@link NoopExpiredRunNotifier}. A module may replace it at startup, before
 * the plugin takes requests.
 */
export class DelegatingExpiredRunNotifier implements ExpiredRunNotifier {
  private inner: ExpiredRunNotifier = new NoopExpiredRunNotifier();

  use(notifier: ExpiredRunNotifier): void {
    this.inner = notifier;
  }

  /** Whether a real notifier has been installed via {@link use}. */
  isInstalled(): boolean {
    return !(this.inner instanceof NoopExpiredRunNotifier);
  }

  notifyExpired(notice: ExpiredRunNotice): Promise<boolean | void> {
    return this.inner.notifyExpired(notice);
  }
}
