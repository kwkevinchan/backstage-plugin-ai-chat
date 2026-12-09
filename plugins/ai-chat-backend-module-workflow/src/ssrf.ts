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
  assertSafeExternalUrl,
  isBlockedIpAddress,
  safeExternalFetch,
  urlForLog,
  type DnsLookupFn,
  type SafeExternalUrlOptions,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';

export { isBlockedIpAddress, urlForLog, type DnsLookupFn };

/**
 * Options controlling URL validation for workflow webhook endpoints.
 *
 * @public
 */
export type SafeUrlOptions = {
  /** Allow `http:` in addition to `https:`. Defaults to `false`. */
  allowHttp?: boolean;
  /**
   * Allow loopback, private, and link-local addresses. Defaults to `false`.
   * Should only be enabled for controlled internal test or development setups.
   */
  allowPrivateNetwork?: boolean;
  /** Optional custom DNS resolver (primarily for testing). */
  dnsLookup?: DnsLookupFn;
};

/**
 * Validates that a workflow endpoint URL is safe against SSRF.
 *
 * @public
 */
export function assertSafeWorkflowUrl(
  rawUrl: string,
  options: SafeUrlOptions = {},
): Promise<URL> {
  const sharedOptions: SafeExternalUrlOptions = {
    ...options,
    label: 'Workflow endpoint',
  };
  return assertSafeExternalUrl(rawUrl, sharedOptions);
}

export function safeFetchRequest(
  baseFetch: typeof fetch,
  rawUrl: string,
  init: RequestInit,
  options: SafeUrlOptions & { authHeaders?: Readonly<Record<string, string>> },
): Promise<Response> {
  return safeExternalFetch(baseFetch, rawUrl, init, {
    ...options,
    label: 'Workflow endpoint',
  });
}
