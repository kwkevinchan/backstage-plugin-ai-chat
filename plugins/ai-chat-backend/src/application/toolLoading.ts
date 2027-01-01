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
  LOAD_TOOLS_TOOL_ID,
  type PolicySettings,
  type ToolLoadingOptions,
} from '@kwkevinchan/ai-chat-harness';
import {
  LIST_DELEGATION_WORKSPACES_TOOL_ID,
  PROPOSE_DELEGATION_TOOL_ID,
} from './delegation/ProposeDelegationToolGateway';
import { CROSS_SESSION_TOOL_IDS } from './conversations/CrossSessionToolGateway';
import { matchesActionPattern } from '../domain/toolset';

export const DEFAULT_MAX_LOADED_TOOLS = 40;
export const DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS = 8000;

/** Per-model progressive tool loading overrides (`aiChat.llm.toolLoading` or `aiChat.models.<id>.toolLoading`). */
export interface ToolLoadingOverride {
  /** Replaces global `aiChat.toolLoading.alwaysLoad` completely (not merged). */
  alwaysLoad?: readonly string[];
  /** Overrides global `aiChat.toolLoading.maxLoadedTools` (1–200). */
  maxLoadedTools?: number;
}

/** Global progressive tool loading settings (`aiChat.toolLoading`). */
export interface ToolLoadingSettings {
  /** Patterns of tools always sent natively. Defaults to `[]`; `['*']` disables the on-demand directory. */
  alwaysLoad: readonly string[];
  /** Optional short descriptions keyed by source prefix or exact tool id (`<= 100` chars). */
  hints: Readonly<Record<string, string>>;
  /** Maximum number of dynamically revealed tools kept in native `tools` at once (1–200, default 40). */
  maxLoadedTools: number;
}

export const DEFAULT_TOOL_LOADING_SETTINGS: ToolLoadingSettings = {
  alwaysLoad: [],
  hints: Object.freeze({}),
  maxLoadedTools: DEFAULT_MAX_LOADED_TOOLS,
};

/**
 * Resolves the harness `ToolLoadingOptions` for one run or session tool list.
 *
 * - Per-model `alwaysLoad` replaces global `alwaysLoad` completely.
 * - `propose_delegation` and `list_delegation_workspaces` are always kept
 *   natively loaded.
 * - When `policy.byTool.load_tools === 'deny'`, falls back to `alwaysLoad: ['*']`
 *   so unpinned tools do not become unreachable.
 */
export function resolveToolLoadingOptions(options: {
  global: ToolLoadingSettings;
  modelOverride?: ToolLoadingOverride;
  policy?: PolicySettings;
  maxToolOutputChars?: number;
}): ToolLoadingOptions {
  const { global, modelOverride, policy, maxToolOutputChars } = options;
  const maxLoadedTools = modelOverride?.maxLoadedTools ?? global.maxLoadedTools;
  const maxLoadToolsOutputChars =
    maxToolOutputChars !== undefined
      ? Math.min(maxToolOutputChars, DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS)
      : DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS;

  const loadToolsDenied = policy?.byTool?.[LOAD_TOOLS_TOOL_ID] === 'deny';
  if (loadToolsDenied) {
    return {
      isAlwaysLoaded: () => true,
      matchToolPattern: matchesActionPattern,
      hints: global.hints,
      maxLoadedTools,
      maxLoadToolsOutputChars,
    };
  }

  const effectiveAlwaysLoad = modelOverride?.alwaysLoad ?? global.alwaysLoad;
  return {
    isAlwaysLoaded: (toolId: string) =>
      toolId === PROPOSE_DELEGATION_TOOL_ID ||
      toolId === LIST_DELEGATION_WORKSPACES_TOOL_ID ||
      CROSS_SESSION_TOOL_IDS.includes(toolId) ||
      effectiveAlwaysLoad.some(pattern =>
        matchesActionPattern(pattern, toolId),
      ),
    matchToolPattern: matchesActionPattern,
    hints: global.hints,
    maxLoadedTools,
    maxLoadToolsOutputChars,
  };
}
