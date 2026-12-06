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

import type { CallContext } from '@kwkevinchan/ai-chat-harness';

/**
 * Extra credentials for one call. Header and environment values override the
 * configured ones of the same name. A line break in a header is ignored.
 * This is the seam for a later per-user token; OAuth is not implemented.
 */
export type McpCredentialExtras = {
  headers?: Record<string, string>;
  env?: Record<string, string>;
};

/**
 * Resolves credentials for one server and the user of the call. Return
 * nothing to use only the configured headers or environment. A different
 * result uses a different connection, so the result should stay the same for
 * the same user.
 */
export type McpCredentialsProvider = (
  serverId: string,
  ctx: CallContext,
) => Promise<McpCredentialExtras | undefined> | McpCredentialExtras | undefined;
