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
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  type PolicySettings,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';

/** The tools of the core. They are not actions and are in no toolset. */
export const BUILT_IN_TOOL_IDS: readonly string[] = [
  UPDATE_PLAN_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  DESCRIBE_PORTAL_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
];

/**
 * A group of tools. The administrator defines it in the configuration (T-01,
 * D-24); the user switches it on or off in their own session within those
 * bounds (T-11).
 */
export type Toolset = {
  id: string;
  title?: string;
  /** Action ID patterns; `*` matches any characters, `:` included. */
  actions: readonly string[];
  /** Action ID patterns that are not part of the toolset. */
  exclude: readonly string[];
  /** Whether a new session has the toolset switched on. */
  default: boolean;
  /** Whether the tools send data out of the organization (T-04). */
  egress: boolean;
};

/**
 * `*` matches any characters, including `:`; everything else matches itself.
 * The match walks the text once, with no regular expression, so a pattern
 * with many `*` cannot make it backtrack.
 */
export function matchesActionPattern(
  pattern: string,
  actionId: string,
): boolean {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === actionId;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (
    actionId.length < first.length + last.length ||
    !actionId.startsWith(first) ||
    !actionId.endsWith(last)
  ) {
    return false;
  }
  let position = first.length;
  const end = actionId.length - last.length;
  for (const part of parts.slice(1, -1)) {
    if (part === '') continue;
    const found = actionId.indexOf(part, position);
    if (found === -1 || found + part.length > end) return false;
    position = found + part.length;
  }
  return true;
}

/** The toolsets that contain an action. */
export function toolsetsOf(
  actionId: string,
  toolsets: readonly Toolset[],
): Toolset[] {
  return toolsets.filter(
    toolset =>
      toolset.actions.some(p => matchesActionPattern(p, actionId)) &&
      !toolset.exclude.some(p => matchesActionPattern(p, actionId)),
  );
}

/** Whether an action is in a toolset that sends data out (T-04). */
export function isEgress(
  actionId: string,
  toolsets: readonly Toolset[],
): boolean {
  return toolsetsOf(actionId, toolsets).some(toolset => toolset.egress);
}

/** The ids of the toolsets that a new session has switched on (D-24). */
export function defaultToolsetIds(toolsets: readonly Toolset[]): string[] {
  return toolsets.filter(toolset => toolset.default).map(toolset => toolset.id);
}

/**
 * The tools that go to the model for one session (T-02, T-11): those in a
 * toolset the session has switched on. A tool in no switched-on toolset is not
 * offered; an id in `sessionChoice` that is not a toolset is ignored, so the
 * session never reaches beyond what the administrator defined.
 */
export function enabledTools(
  all: readonly ToolDescriptor[],
  toolsets: readonly Toolset[],
  sessionChoice: readonly string[],
): ToolDescriptor[] {
  const chosen = new Set(sessionChoice);
  const active = toolsets.filter(toolset => chosen.has(toolset.id));
  return all.filter(tool => toolsetsOf(tool.id, active).length > 0);
}

/**
 * The tools the policy sets to `allow` although they are not read-only or
 * send data out (`egress`). The policy never lets them run without approval
 * (D-06, T-03, T-04); the list is for a warning to the administrator.
 */
export function unsafeAllows(
  tools: readonly ToolDescriptor[],
  settings: PolicySettings,
): string[] {
  const byTool = settings.byTool ?? {};
  return tools
    .filter(
      tool =>
        (tool.readOnly !== true || tool.egress === true) &&
        Object.prototype.hasOwnProperty.call(byTool, tool.id) &&
        byTool[tool.id] === 'allow',
    )
    .map(tool => tool.id);
}

/**
 * The toolsets whose tools go to the model for one session (T-08, T-11, X-01):
 * the ones the session switched on, that the agent names (an agent without
 * `toolsets` names all of them) and that the user may use.
 */
export function offeredToolsetIds(
  sessionChoice: readonly string[],
  agentToolsets: readonly string[] | undefined,
  usable: readonly string[],
): string[] {
  const allowed = new Set(usable);
  const named =
    agentToolsets === undefined ? undefined : new Set(agentToolsets);
  return sessionChoice.filter(
    id => allowed.has(id) && (named === undefined || named.has(id)),
  );
}
