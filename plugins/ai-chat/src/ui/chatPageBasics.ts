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

import type {
  ChatInputConfig,
  ChatToolset,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import type { SessionListActivity } from '../adapters/assistantUi/threadListAdapter';
import type { SendContentsStore } from '../application/sendContents';
import type { A2AAuthState } from '../application/useA2AAuth';
import type { McpServersState } from '../application/useMcpServers';
import { pageContextOf } from '../application/usePageContext';
import { pageKey } from '../domain/references';

/** The path segment before the id of an expired session: `<page>/expired/<id>`. */
export const EXPIRED_SEGMENT = 'expired';

/** What the chat page gives to each of its conversations. */
export type ChatPageBasics = {
  api: AiChatApi;
  basePath: string;
  toolsets: ChatToolset[];
  mcpServers?: McpServersState;
  a2aAuth?: A2AAuthState;
  inputConfig?: ChatInputConfig;
  liveActivity?: SessionListActivity;
  onChanged(): void;
  /** The box of the page, kept across its conversations. */
  contents: SendContentsStore;
  getActiveSessionId(): string | undefined;
  onActiveSessionChange(sessionId: string): void;
  onClearActiveSession(matchId?: string): void;
};

/**
 * The chat page is one page for the page switch of the box, whatever
 * conversation is open: a new conversation opens on its own path, and its
 * first message keeps the choice of the user.
 */
export function chatPageKey(basePath: string, entityRef?: string): string {
  return pageKey(pageContextOf(basePath || '/', entityRef));
}
