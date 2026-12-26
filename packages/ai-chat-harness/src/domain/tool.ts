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

import type { JsonObject } from './item';

/**
 * Built-in tool id with which the model requests explicit user approval to
 * capture a fresh snapshot of the page the user is currently viewing.
 *
 * @public
 */
export const READ_CURRENT_PAGE_TOOL_ID = 'read_current_page';

/**
 * A tool as the loop sees it. The host builds it from an action of the
 * actions registry and the settings of the toolset.
 *
 * @public
 */
export type ToolDescriptor = {
  id: string;
  /** A short name for the screen. */
  title?: string;
  description: string;
  /**
   * One line about the tool for a prompt that lists many tools. Only set when
   * the organization controls the text of the tool, so never for a remote MCP
   * server.
   */
  summary?: string;
  /** JSON Schema of the input. */
  inputSchema: JsonObject;
  /** A hash of the schema, stored with each call (T-06). */
  schemaHash: string;
  /**
   * Whether the tool only reads. Anything but `true` counts as not read-only
   * (D-06).
   */
  readOnly: boolean;
  /**
   * Whether the tool sends data out of the organization; set by the
   * administrator on the toolset (T-04).
   */
  egress?: boolean;
};
