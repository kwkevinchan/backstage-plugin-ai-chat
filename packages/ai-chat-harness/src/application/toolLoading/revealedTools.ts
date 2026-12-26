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
  withoutRetried,
  type ContextBudget,
  type Item,
  type ToolCallItem,
  type ToolDescriptor,
} from '../../domain';
import { withoutLostInserts } from '../../domain/inputs';
import { isRecord } from '../../domain/item';
import { estimateTokens } from '../../domain/modelInput/tokens';
import { compareStrings, sortToolsById } from '../../domain/modelInput/tools';
import {
  FIXED_BUILT_IN_TOOL_IDS,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
} from '../builtInToolIds';
import type { ToolLoadingRecord } from '../ports/RunObserver';
import type { ToolLoadingOptions } from '../types';

/** Default maximum number of dynamically revealed tools kept in native `tools`. */
const DEFAULT_MAX_LOADED_TOOLS = 40;

/**
 * How many on-demand tools may be native at once: their number, the tokens of
 * their schemas together, and the tokens of a tool that is alone.
 */
export function revealLimitsOf(
  budget: ContextBudget,
  options?: Pick<ToolLoadingOptions, 'maxLoadedTools'>,
): { maxCount: number; tokenCap: number; singleToolCap: number } {
  return {
    maxCount: Math.max(
      1,
      Math.floor(options?.maxLoadedTools ?? DEFAULT_MAX_LOADED_TOOLS),
    ),
    tokenCap: Math.floor(budget.tokenBudget * 0.3),
    singleToolCap: Math.floor(budget.tokenBudget * 0.5),
  };
}

/**
 * Result of partitioning offered tools into always-native and on-demand sets.
 *
 * @public
 */
export type ToolLoadingPartition = {
  /** `true` when at least one offered tool is deferred to the on-demand directory. */
  active: boolean;
  /** Tools always sent natively, sorted by `id`. */
  alwaysNative: ToolDescriptor[];
  /** Offered tools deferred to the on-demand directory, sorted by `id`. */
  onDemand: ToolDescriptor[];
};

/**
 * Splits `offered` tools into always-native and on-demand sets.
 *
 * Fixed built-ins (`load_skill`, `update_plan`, `load_tools`,
 * `read_current_page`) and tools matched
 * by `toolLoading.isAlwaysLoaded` stay in `alwaysNative`. When `toolLoading` is
 * omitted or no tool is deferred to `onDemand`, `active` is `false` and all
 * offered tools stay in `alwaysNative`.
 *
 * @public
 */
export function partitionToolsForLoading(
  offered: readonly ToolDescriptor[],
  toolLoading?: Pick<ToolLoadingOptions, 'isAlwaysLoaded'>,
): ToolLoadingPartition {
  const sorted = sortToolsById(offered);
  if (!toolLoading) {
    return { active: false, alwaysNative: sorted, onDemand: [] };
  }
  const alwaysNative: ToolDescriptor[] = [];
  const onDemand: ToolDescriptor[] = [];
  for (const tool of sorted) {
    if (
      FIXED_BUILT_IN_TOOL_IDS.has(tool.id) ||
      toolLoading.isAlwaysLoaded(tool.id)
    ) {
      alwaysNative.push(tool);
    } else {
      onDemand.push(tool);
    }
  }
  if (onDemand.length === 0) {
    return { active: false, alwaysNative: sorted, onDemand: [] };
  }
  return { active: true, alwaysNative, onDemand };
}

/**
 * Dynamically revealed tools derived from the session's `ItemLog`.
 *
 * @public
 */
export type RevealedToolsResult = {
  /** Currently revealed tools in cache-friendly insertion order. */
  revealed: ToolDescriptor[];
  /** Number of previously revealed offered tools evicted by count or token caps. */
  evictedCount: number;
};

/**
 * Reconstructs the LRU state of dynamically revealed tools from the session's
 * `ItemLog` and applies the shared `maxCount` / `tokenCap` / `singleToolCap`
 * eviction policy.
 */
function buildActiveRevealedState(
  items: readonly Item[],
  onDemandById: ReadonlyMap<string, ToolDescriptor>,
  budget: ContextBudget,
  options?: Pick<ToolLoadingOptions, 'maxLoadedTools'>,
): {
  active: Map<string, { lastUsedOrder: number }>;
  everActivated: Set<string>;
  tick: number;
  tokensOf(toolId: string): number;
  enforceLimits(): string[];
  limits: { maxCount: number; tokenCap: number; singleToolCap: number };
} {
  const limits = revealLimitsOf(budget, options);
  const { maxCount, tokenCap, singleToolCap } = limits;
  const tokenCache = new Map<string, number>();
  const tokensOf = (toolId: string): number => {
    const cached = tokenCache.get(toolId);
    if (cached !== undefined) return cached;
    const descriptor = onDemandById.get(toolId);
    const estimate = descriptor
      ? estimateTokens(JSON.stringify(descriptor))
      : 0;
    tokenCache.set(toolId, estimate);
    return estimate;
  };

  const live = [...withoutRetried(items)].sort((a, b) => a.seq - b.seq);
  const callsById = new Map<string, ToolCallItem>();
  // Insertion order in `active` matches cache-friendly append order.
  const active = new Map<string, { lastUsedOrder: number }>();
  const everActivated = new Set<string>();
  let tick = 0;

  const enforceLimits = (): string[] => {
    const evicted: string[] = [];
    let totalTokens = 0;
    for (const id of active.keys()) {
      totalTokens += tokensOf(id);
    }
    while (active.size > 0) {
      const overCount = active.size > maxCount;
      const overTokens = totalTokens > tokenCap;
      if (!overCount && !overTokens) break;
      if (!overCount && active.size === 1 && totalTokens <= singleToolCap) {
        break;
      }
      // Evict least-recently-used entry (earliest insertion breaks ties).
      let victimId: string | undefined;
      let victimOrder = Infinity;
      for (const [id, meta] of active.entries()) {
        if (meta.lastUsedOrder < victimOrder) {
          victimOrder = meta.lastUsedOrder;
          victimId = id;
        }
      }
      if (victimId === undefined) break;
      active.delete(victimId);
      evicted.push(victimId);
      totalTokens -= tokensOf(victimId);
    }
    return evicted;
  };

  for (const item of live) {
    if (item.kind === 'tool_call') {
      callsById.set(item.callId, item);
      const existing = active.get(item.toolId);
      if (existing) {
        existing.lastUsedOrder = ++tick;
      }
      continue;
    }
    if (item.kind !== 'tool_result' || item.status !== 'ok') {
      continue;
    }
    const call = callsById.get(item.callId);
    if (!call) continue;
    const activatedIds = extractActivatedToolIds(call.toolId, item.output);
    if (activatedIds.length === 0) continue;

    // Same-batch new tools are sorted by id for deterministic append order.
    const validIds = [...new Set(activatedIds)]
      .filter(id => onDemandById.has(id))
      .sort(compareStrings);
    if (validIds.length === 0) continue;

    for (const id of validIds) {
      everActivated.add(id);
      const existing = active.get(id);
      if (existing) {
        existing.lastUsedOrder = ++tick;
      } else {
        active.set(id, { lastUsedOrder: ++tick });
      }
    }
    enforceLimits();
  }

  return { active, everActivated, tick, tokensOf, enforceLimits, limits };
}

/**
 * Reconstructs the active set of dynamically revealed tools from the session's
 * full `ItemLog` (ignoring summary `coversUpToSeq` so summaries never drop
 * revealed tools, while respecting `withoutRetried`).
 *
 * - Trusts only `tool_result` items with `status === 'ok'` for `load_skill`
 *   (`output.activatedTools`) and `load_tools` (`output.activated`).
 * - Updates LRU recency when a revealed tool is re-activated or invoked without
 *   reordering the array until eviction is required.
 * - Enforces both `maxLoadedTools` (default 40) and a 30% schema token budget
 *   (`floor(budget.tokenBudget * 0.3)`), keeping at least the single most
 *   recently used tool when its schema is at most 50% of `tokenBudget`.
 * - Intersects against `onDemandById`, dropping removed, denied, or already
 *   always-loaded tools immediately.
 *
 * @public
 */
export function resolveRevealedTools(
  items: readonly Item[],
  onDemandById: ReadonlyMap<string, ToolDescriptor>,
  budget: ContextBudget,
  options?: Pick<ToolLoadingOptions, 'maxLoadedTools'>,
): RevealedToolsResult {
  if (onDemandById.size === 0 || items.length === 0) {
    return { revealed: [], evictedCount: 0 };
  }

  const { active, everActivated } = buildActiveRevealedState(
    items,
    onDemandById,
    budget,
    options,
  );

  const revealed: ToolDescriptor[] = [];
  for (const id of active.keys()) {
    const descriptor = onDemandById.get(id);
    if (descriptor) revealed.push(descriptor);
  }
  return {
    revealed,
    evictedCount: Math.max(0, everActivated.size - revealed.length),
  };
}

/**
 * Plans which on-demand tools from a `load_tools` call can actually stay
 * revealed under the shared `maxLoadedTools`, 30% schema token budget, and
 * 50% single-tool cap, and reports any previously revealed tools that will be
 * evicted by LRU.
 */
export function planRevealedToolActivation(options: {
  items: readonly Item[];
  onDemandById: ReadonlyMap<string, ToolDescriptor>;
  requestedIds: readonly string[];
  budget: ContextBudget;
  toolLoading?: Pick<ToolLoadingOptions, 'maxLoadedTools'>;
}): {
  alreadyRevealedIds: ReadonlySet<string>;
  acceptedIds: string[];
  overflowIds: string[];
  evictedIds: string[];
} {
  const { items, onDemandById, requestedIds, budget, toolLoading } = options;
  const state = buildActiveRevealedState(
    items,
    onDemandById,
    budget,
    toolLoading,
  );
  const alreadyRevealedIds = new Set(state.active.keys());

  const validRequested = [...new Set(requestedIds)]
    .filter(id => onDemandById.has(id))
    .sort(compareStrings);

  if (validRequested.length === 0) {
    return {
      alreadyRevealedIds,
      acceptedIds: [],
      overflowIds: [],
      evictedIds: [],
    };
  }

  const { maxCount, tokenCap, singleToolCap } = state.limits;
  const acceptedIds: string[] = [];
  const overflowIds: string[] = [];
  let batchTokens = 0;

  for (const id of validRequested) {
    const tokens = state.tokensOf(id);
    if (tokens > singleToolCap) {
      overflowIds.push(id);
      continue;
    }
    const nextCount = acceptedIds.length + 1;
    const nextTokens = batchTokens + tokens;
    const fitsBatch =
      nextCount <= maxCount &&
      (nextTokens <= tokenCap ||
        (nextCount === 1 && nextTokens <= singleToolCap));
    if (fitsBatch) {
      acceptedIds.push(id);
      batchTokens = nextTokens;
    } else {
      overflowIds.push(id);
    }
  }

  if (acceptedIds.length === 0) {
    return {
      alreadyRevealedIds,
      acceptedIds,
      overflowIds,
      evictedIds: [],
    };
  }

  const beforeIds = new Set(state.active.keys());
  let tick = state.tick;
  for (const id of acceptedIds) {
    const existing = state.active.get(id);
    if (existing) {
      existing.lastUsedOrder = ++tick;
    } else {
      state.active.set(id, { lastUsedOrder: ++tick });
    }
  }
  const allEvicted = state.enforceLimits();
  const evictedIds = allEvicted.filter(id => beforeIds.has(id));

  return {
    alreadyRevealedIds,
    acceptedIds,
    overflowIds,
    evictedIds,
  };
}

/**
 * Promotes page-scoped `actions` from the latest user message carrying page
 * context in the live window (after the latest summary, excluding lost inserts
 * and retried items) into native model tools for the current step.
 *
 * Only tools present in `onDemandById` (already filtered by permissions,
 * enabled toolsets, and policy) and not already in `alreadyRevealed` are
 * returned, sorted by `id` for deterministic prompt-cache ordering.
 */
export function resolvePagePromotedTools(
  items: readonly Item[],
  onDemandById: ReadonlyMap<string, ToolDescriptor>,
  alreadyRevealed: readonly ToolDescriptor[],
): ToolDescriptor[] {
  if (onDemandById.size === 0 || items.length === 0) {
    return [];
  }
  let newestSummarySeq = 0;
  for (const item of items) {
    if (item.kind === 'summary' && item.coversUpToSeq > newestSummarySeq) {
      newestSummarySeq = item.coversUpToSeq;
    }
  }
  const afterSummary = items.filter(
    item => item.kind !== 'summary' && item.seq > newestSummarySeq,
  );
  const live = [...withoutRetried(withoutLostInserts(afterSummary))].sort(
    (a, b) => a.seq - b.seq,
  );

  let latestPageActions: readonly string[] | undefined;
  for (let i = live.length - 1; i >= 0; i--) {
    const item = live[i];
    if (item.kind === 'user_message' && item.page !== undefined) {
      latestPageActions = item.page.actions;
      break;
    }
  }
  if (!latestPageActions || latestPageActions.length === 0) {
    return [];
  }

  const revealedIds = new Set(alreadyRevealed.map(tool => tool.id));
  const promotedIds = new Set<string>();
  const promoted: ToolDescriptor[] = [];
  for (const actionId of latestPageActions) {
    if (revealedIds.has(actionId) || promotedIds.has(actionId)) continue;
    const descriptor = onDemandById.get(actionId);
    if (descriptor) {
      promotedIds.add(actionId);
      promoted.push(descriptor);
    }
  }
  return sortToolsById(promoted);
}

function extractActivatedToolIds(toolId: string, output: unknown): string[] {
  if (!isRecord(output)) return [];
  if (toolId === LOAD_SKILL_TOOL_ID) {
    return readIdList(output.activatedTools);
  }
  if (toolId === LOAD_TOOLS_TOOL_ID) {
    return readIdList(output.activated);
  }
  return [];
}

function readIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length > 0) {
      ids.push(entry);
    } else if (
      isRecord(entry) &&
      typeof entry.id === 'string' &&
      entry.id.length > 0
    ) {
      ids.push(entry.id);
    }
  }
  return ids;
}

/**
 * Collects the sorted, deduplicated union of all currently offered tool ids
 * and all historical `tool_call` tool ids so model adapters compute stable
 * encoded names across steps.
 */
export function collectAllToolIds(
  offered: readonly ToolDescriptor[],
  items: readonly Item[],
): string[] {
  const ids = new Set<string>();
  for (const tool of offered) {
    ids.add(tool.id);
  }
  for (const item of withoutRetried(items)) {
    if (item.kind === 'tool_call') {
      ids.add(item.toolId);
    }
  }
  return [...ids].sort(compareStrings);
}

/**
 * Computes progressive tool loading observability metrics for one step.
 */
export function computeToolLoadingRecord(options: {
  baseOffered: readonly ToolDescriptor[];
  onDemandCount: number;
  nativeTools: readonly ToolDescriptor[];
  revealedCount: number;
  evictedCount: number;
  directoryText: string;
}): ToolLoadingRecord {
  const fullNativeTokens = estimateTokens(
    JSON.stringify(sortToolsById(options.baseOffered)),
  );
  const actualTokens =
    estimateTokens(JSON.stringify(options.nativeTools)) +
    estimateTokens(options.directoryText);
  return {
    directoryCount: options.onDemandCount,
    nativeCount: options.nativeTools.length,
    revealedCount: options.revealedCount,
    evictedCount: options.evictedCount,
    estimatedSavedTokens: Math.max(0, fullNativeTokens - actualTokens),
  };
}
