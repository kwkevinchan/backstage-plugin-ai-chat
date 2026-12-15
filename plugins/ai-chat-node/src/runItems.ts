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

import { createExtensionPoint } from '@backstage/backend-plugin-api';
import type { Item } from '@kwkevinchan/ai-chat-harness';

/**
 * The Session Items of one run, as {@link AiChatRunItemsReader} returns them.
 *
 * @public
 */
export interface AiChatRunItems {
  /** The session the run belongs to. */
  readonly sessionId: string;
  /** The run. */
  readonly runId: string;
  /**
   * The items of the session that were written for this run (the items
   * whose run is this one), in the order of `seq`, in the same shape as the
   * stored items.
   */
  readonly items: readonly Item[];
}

/**
 * Reads the Session Items of one run, without changing anything. A backend
 * module gets it from {@link aiChatRunItemsExtensionPoint}.
 *
 * @public
 */
export interface AiChatRunItemsReader {
  /**
   * The items of the run `runId`, when the session of the run belongs to
   * `userRef`.
   *
   * Returns `undefined` when the run does not exist, when its session
   * belongs to another user, or when `runId` or `userRef` is empty. The
   * cases cannot be told apart, so a caller learns nothing about the runs of
   * other users.
   */
  readRunItems(input: {
    runId: string;
    userRef: string;
  }): Promise<AiChatRunItems | undefined>;
}

/**
 * Gives a backend module the {@link AiChatRunItemsReader} of the AI chat.
 *
 * Modules of the plugin run their init before the plugin itself, which opens
 * the database. The extension point is registered before any init, and the
 * reader it gives waits until the plugin has connected the database, so a
 * module can keep the reader from its init and use it later.
 *
 * @public
 */
export interface AiChatRunItemsExtensionPoint {
  /** The read-only reader of the items of a run. */
  getRunItemsReader(): AiChatRunItemsReader;
}

/**
 * The extension point through which a backend module reads the Session Items
 * of a run.
 *
 * @public
 */
export const aiChatRunItemsExtensionPoint =
  createExtensionPoint<AiChatRunItemsExtensionPoint>({
    id: 'ai-chat.run-items',
  });
