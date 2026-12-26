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

import { decidePolicy, type Item, type ToolDescriptor } from '../../domain';
import { sortToolsById } from '../../domain/modelInput/tools';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  FIXED_BUILT_IN_TOOL_IDS,
  UPDATE_PLAN_TOOL_ID,
} from '../builtInToolIds';
import type { Skill } from '../ports/extensions';
import { loadToolsDescriptor } from '../toolLoading/loadTools';
import {
  partitionToolsForLoading,
  resolvePagePromotedTools,
  resolveRevealedTools,
} from '../toolLoading/revealedTools';
import type {
  AdvanceRunDeps,
  AdvanceRunRequest,
  ToolLoadingOptions,
} from '../types';
import { settle } from './abortable';
import { updatePlanDescriptor } from './plan';
import { describePortalDescriptor } from './portal';
import { readCurrentPageDescriptor } from './readCurrentPage';
import { loadSkillDescriptor } from './skills';

/**
 * The tools that are not fixed built-ins: the ones of the gateway, and
 * `describe_portal`, which loads on demand like them. A built-in tool takes
 * the place of a tool of the gateway with its id. `undefined` means the signal
 * aborted: the gateway may not look at it.
 */
async function listOtherTools(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
): Promise<ToolDescriptor[] | undefined> {
  const listed = await settle(
    () => deps.tools.list(req.ctx, { signal: req.signal }),
    req.signal,
  );
  if (listed.aborted) return undefined;
  if (!listed.ok) throw listed.error;
  const portal = req.describePortal ? [describePortalDescriptor()] : [];
  return [
    ...listed.value.filter(
      tool =>
        !FIXED_BUILT_IN_TOOL_IDS.has(tool.id) &&
        !(req.describePortal && tool.id === DESCRIBE_PORTAL_TOOL_ID),
    ),
    ...portal,
  ];
}

/** The tools that a call of `load_tools` or `load_skill` can activate. */
export async function listActivatableTools(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
): Promise<ToolDescriptor[] | undefined> {
  const tools = await listOtherTools(deps, req);
  return tools?.filter(tool => isAllowed(req, tool));
}

/** The skills the model may load: none when the policy denies `load_skill`. */
export function offeredSkillsOf(
  req: AdvanceRunRequest,
  skills: readonly Skill[],
): readonly Skill[] {
  return skills.length > 0 && isAllowed(req, loadSkillDescriptor(skills))
    ? skills
    : [];
}

/** A tool the policy denies is not offered to the model. */
function isAllowed(req: AdvanceRunRequest, tool: ToolDescriptor): boolean {
  return decidePolicy(tool, req.policy) !== 'deny';
}

/** The tools of one step. */
export type OfferedTools = {
  /** Every tool a call can name, by id: also the ones the policy denies. */
  byId: ReadonlyMap<string, ToolDescriptor>;
  /** The tools the policy lets the model use, without `load_tools`. */
  base: ToolDescriptor[];
  /** The tools the policy lets the model use. */
  offered: ToolDescriptor[];
  /** Set when some tools are only in the directory until they are loaded. */
  onDemand?: {
    tools: ToolDescriptor[];
    alwaysNative: ToolDescriptor[];
    loading: ToolLoadingOptions;
  };
};

/**
 * Works out the tools of one step. An agent that plans first gets only
 * `update_plan` in the first step of a run (X-07); a call of another tool in
 * that step is refused. `undefined` means the signal aborted.
 */
export async function listOfferedTools(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  skills: readonly Skill[],
  planFirst: boolean,
): Promise<OfferedTools | undefined> {
  const others = await listOtherTools(deps, req);
  if (others === undefined) return undefined;
  const available = planFirst
    ? [updatePlanDescriptor()]
    : [
        ...others,
        ...(skills.length > 0 ? [loadSkillDescriptor(skills)] : []),
        ...(req.readCurrentPageEnabled === true
          ? [readCurrentPageDescriptor()]
          : []),
        updatePlanDescriptor(),
      ];
  const base = available.filter(tool => isAllowed(req, tool));
  const withoutLoading: OfferedTools = {
    byId: new Map(available.map(tool => [tool.id, tool])),
    base,
    offered: base,
  };

  const loadTools = loadToolsDescriptor();
  if (planFirst || !req.toolLoading || !isAllowed(req, loadTools)) {
    return withoutLoading;
  }
  const partition = partitionToolsForLoading(base, req.toolLoading);
  if (!partition.active) return withoutLoading;
  return {
    byId: new Map([...available, loadTools].map(tool => [tool.id, tool])),
    base,
    offered: [...base, loadTools],
    onDemand: {
      tools: partition.onDemand,
      alwaysNative: sortToolsById([...partition.alwaysNative, loadTools]),
      loading: req.toolLoading,
    },
  };
}

/** Whether the model may write a plan: the policy can deny `update_plan`. */
export function offersPlan(tools: OfferedTools): boolean {
  return tools.offered.some(tool => tool.id === UPDATE_PLAN_TOOL_ID);
}

/** The tools whose schema goes to the model in one step. */
export type NativeTools = {
  tools: ToolDescriptor[];
  revealedCount: number;
  evictedCount: number;
};

/**
 * The tools whose schema goes to the model: every offered tool, or, when some
 * load on demand, the ones that always load, then the ones the session loaded,
 * then the ones of the page the user is on.
 */
export async function nativeToolsOf(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  { offered, onDemand }: OfferedTools,
): Promise<NativeTools> {
  if (!onDemand) {
    return { tools: offered, revealedCount: 0, evictedCount: 0 };
  }
  const byId = new Map(onDemand.tools.map(tool => [tool.id, tool]));
  // `items` was read with `fromLatestSummary: true`, which omits earlier
  // `load_tools` / `load_skill` results covered by the summary. Read the
  // full log only when a summary is present so revealed tools survive
  // summaries across subsequent turns and retries.
  const wholeLog = items.some(item => item.kind === 'summary')
    ? await deps.items.read(req.ctx.sessionId)
    : items;
  const { revealed, evictedCount } = resolveRevealedTools(
    wholeLog,
    byId,
    req.budget,
    onDemand.loading,
  );
  return {
    tools: [
      ...onDemand.alwaysNative,
      ...revealed,
      ...resolvePagePromotedTools(items, byId, revealed),
    ],
    revealedCount: revealed.length,
    evictedCount,
  };
}
