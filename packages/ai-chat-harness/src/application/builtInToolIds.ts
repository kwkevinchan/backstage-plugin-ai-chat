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

import { READ_CURRENT_PAGE_TOOL_ID } from '../domain';

export { READ_CURRENT_PAGE_TOOL_ID };

/**
 * Built-in tool id with which the model writes or replaces the plan of the
 * session (D-07, D-08, X-06).
 *
 * @public
 */
export const UPDATE_PLAN_TOOL_ID = 'update_plan';

/**
 * Built-in read-only tool id that loads the full instructions of an available
 * skill on demand (D-08, X-04).
 *
 * @public
 */
export const LOAD_SKILL_TOOL_ID = 'load_skill';

/**
 * Built-in read-only tool id that inspects tool sources or activates on-demand
 * tools into native model tools for subsequent steps.
 *
 * @public
 */
export const LOAD_TOOLS_TOOL_ID = 'load_tools';

/**
 * Built-in tool id with which the model asks what this portal has: its
 * plugins, pages and entity tabs.
 *
 * @public
 */
export const DESCRIBE_PORTAL_TOOL_ID = 'describe_portal';

/** Fixed built-in tool ids that stay natively loaded and are never placed in the directory. */
export const FIXED_BUILT_IN_TOOL_IDS: ReadonlySet<string> = new Set([
  LOAD_SKILL_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
]);
