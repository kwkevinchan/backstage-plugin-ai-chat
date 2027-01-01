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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { positiveInt } from './readers';

/** How long a tool or action on a conversation waits, and where it points. */
export type ConversationWaitSettings = {
  /** The wait when the caller names none. */
  defaultWaitSeconds: number;
  /** The longest wait; a longer one is cut to this. */
  maxWaitSeconds: number;
  /** The path of the chat page, without a slash at the end. */
  chatPath: string;
};

/** `aiChat.conversations`. */
export type ConversationsConfig = {
  mcpActions: ConversationWaitSettings & { enabled: boolean };
  crossSession: ConversationWaitSettings & {
    enabled: boolean;
    maxDepth: number;
  };
};

/** Reads `aiChat.conversations`; `config` is the `aiChat` section. */
export function readConversations(config: Config): ConversationsConfig {
  return {
    mcpActions: {
      enabled:
        config.getOptionalBoolean('conversations.mcpActions.enabled') === true,
      ...readWaitSettings(config, 'conversations.mcpActions'),
    },
    crossSession: {
      enabled:
        config.getOptionalBoolean('conversations.crossSession.enabled') ===
        true,
      maxDepth: positiveInt(
        config,
        'conversations.crossSession.maxDepth',
        2,
        1,
        3,
      ),
      ...readWaitSettings(config, 'conversations.crossSession'),
    },
  };
}

function readWaitSettings(
  config: Config,
  path: string,
): ConversationWaitSettings {
  const chatPath = config.getOptionalString(`${path}.chatPath`) ?? '/ai-chat';
  if (!chatPath.startsWith('/')) {
    throw new InputError(`aiChat.${path}.chatPath must start with "/"`);
  }
  return {
    defaultWaitSeconds: positiveInt(
      config,
      `${path}.defaultWaitSeconds`,
      20,
      0,
    ),
    maxWaitSeconds: positiveInt(config, `${path}.maxWaitSeconds`, 50, 0),
    chatPath: chatPath.replace(/\/+$/, ''),
  };
}
