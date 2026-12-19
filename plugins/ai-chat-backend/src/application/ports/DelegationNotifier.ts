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
 * Facts about a delegation chain that expired or failed renewal. Contains only
 * non-secret session routing metadata — never tokens or tool output.
 */
export type DelegationExpiredNotice = {
  ownerRef: string;
  sessionId: string;
  chainId: string;
  sessionTitle?: string;
  /** The path of the session in the app, such as `/ai-chat/<session id>`. */
  link: string;
};

/**
 * Sends a persistent Backstage notification to the session owner when a
 * delegated run's grant expires or fails background renewal.
 */
export interface DelegationNotifier {
  notifyDelegationExpired(
    notice: DelegationExpiredNotice,
  ): Promise<boolean | void>;
}

/** Does nothing. Used when the Notifications module is not installed. */
export class NoopDelegationNotifier implements DelegationNotifier {
  async notifyDelegationExpired(
    _notice: DelegationExpiredNotice,
  ): Promise<void> {}
}

/**
 * Forwards to whatever delegation notifier is installed. Starts as
 * {@link NoopDelegationNotifier}.
 */
export class DelegatingDelegationNotifier implements DelegationNotifier {
  private inner: DelegationNotifier = new NoopDelegationNotifier();

  use(notifier: DelegationNotifier): void {
    this.inner = notifier;
  }

  notifyDelegationExpired(
    notice: DelegationExpiredNotice,
  ): Promise<boolean | void> {
    return this.inner.notifyDelegationExpired(notice);
  }
}
