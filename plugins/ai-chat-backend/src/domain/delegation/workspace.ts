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

import type { ChatDelegationStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The format of the ID of a workspace of the agent runtime. */
export const WORKSPACE_ID_RE = /^ws-[0-9a-f]{32}$/;

/** How many reusable workspaces are listed when no limit is asked for. */
export const DEFAULT_REUSABLE_WORKSPACES = 10;

/** The most reusable workspaces that are listed at once. */
export const MAX_REUSABLE_WORKSPACES = 20;

/** How many days an idle workspace of the agent runtime stays usable. */
export const DEFAULT_WORKSPACE_IDLE_TTL_DAYS = 7;

/** How many days after its creation a workspace of the agent runtime ends. */
export const DEFAULT_WORKSPACE_MAX_LIFETIME_DAYS = 30;

/** The errors of the agent runtime that say a workspace cannot be used again. */
export const TERMINAL_WORKSPACE_ERRORS = [
  'workspace_expired',
  'workspace_destroyed',
  'workspace_not_found',
] as const;

/** A workspace of an earlier delegation of the user. */
export type ReusableWorkspace = {
  workspaceId: string;
  /** Goal, repository and branch of the latest delegation that used it. */
  goal: string;
  repo?: string;
  baseBranch?: string;
  status: ChatDelegationStatus;
  /** True when a delegation of the current session used it. */
  inCurrentSession: boolean;
  updatedAt: string;
};
