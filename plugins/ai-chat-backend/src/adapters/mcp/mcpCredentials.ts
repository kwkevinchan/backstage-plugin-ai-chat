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

import { createHash } from 'node:crypto';
import type { CallContext } from '@kwkevinchan/ai-chat-harness';
import type { McpCredentialExtras } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { McpServerConfig } from '../../config/mcp';
import { stableStringify } from '../tools/schemaHash';

export type { McpCredentialExtras };

/**
 * Resolves credentials for one server and the user of the call. Return
 * `undefined` to use only the configured static headers or environment (on
 * static servers) or to fail closed (on personal servers).
 */
export type McpCredentialsProvider = (
  serverId: string,
  ctx: CallContext,
  signal?: AbortSignal,
) => Promise<McpCredentialExtras | undefined> | McpCredentialExtras | undefined;

/** Reads `principal.userRef` from a harness `CallContext` if present. */
export function userRefOf(ctx: CallContext): string | undefined {
  const principal = ctx.principal;
  if (!principal || typeof principal !== 'object') return undefined;
  const ref = (principal as { userRef?: unknown }).userRef;
  return typeof ref === 'string' && ref.length > 0 ? ref : undefined;
}

/** True when `extras` contains at least one header or environment variable. */
export function hasCredentialExtras(
  extras: McpCredentialExtras | undefined,
): boolean {
  if (!extras) return false;
  const headers = extras.headers ? Object.keys(extras.headers).length : 0;
  const env = extras.env ? Object.keys(extras.env).length : 0;
  return headers > 0 || env > 0;
}

/**
 * True when `extras` supplies at least one valid, non-empty credential for the
 * server's transport kind. Used for fail-closed enforcement on personal servers.
 */
export function hasUsablePersonalCredentials(
  server: McpServerConfig,
  extras: McpCredentialExtras | undefined,
): boolean {
  if (!extras) return false;
  if (server.transport.kind === 'http') {
    for (const [name, value] of Object.entries(extras.headers ?? {})) {
      if (
        name.length > 0 &&
        value.length > 0 &&
        !/[\r\n\0]/.test(name) &&
        !/[\r\n\0]/.test(value)
      ) {
        return true;
      }
    }
    return false;
  }
  for (const [name, value] of Object.entries(extras.env ?? {})) {
    if (
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
      value.length > 0 &&
      !value.includes('\0')
    ) {
      return true;
    }
  }
  return false;
}

/** Deterministic SHA-256 hash of credential extras for change detection. */
export function credentialHashOf(
  extras: McpCredentialExtras | undefined,
): string {
  const headers = extras?.headers ?? {};
  const env = extras?.env ?? {};
  if (Object.keys(headers).length === 0 && Object.keys(env).length === 0) {
    return '';
  }
  return createHash('sha256')
    .update(stableStringify({ env, headers }))
    .digest('hex');
}
