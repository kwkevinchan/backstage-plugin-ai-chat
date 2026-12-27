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

import type { ChatToolset } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** Fallback title shown when a session has neither a title nor a preview title. */
export const DEFAULT_SESSION_TITLE = 'New conversation';

/** Ids of the toolsets marked as enabled by default for a new conversation. */
export function defaultToolsetIds(toolsets: readonly ChatToolset[]): string[] {
  return toolsets.filter(item => item.default).map(item => item.id);
}

/**
 * Toolset selection payload for creating a new session.
 * When `toolsets` is empty, returns `undefined` so the backend applies its own defaults.
 */
export function defaultToolsetsRequest(
  toolsets: readonly ChatToolset[],
  chosen?: readonly string[],
): { enabledToolsets: string[] } | undefined {
  return toolsets.length > 0
    ? {
        enabledToolsets: chosen ? [...chosen] : defaultToolsetIds(toolsets),
      }
    : undefined;
}
