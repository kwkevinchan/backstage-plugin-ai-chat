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
  decidePolicy,
  withoutRetried,
  type ContextBudget,
  type Item,
  type JsonObject,
  type PolicySettings,
  type PromptOverrides,
  type ToolCallItem,
  type ToolDescriptor,
} from '../../domain';
import { withoutLostInserts } from '../../domain/inputs';
import {
  TOOL_DIRECTORY_NOTICE,
  TOOL_DIRECTORY_USAGE,
} from '../../domain/modelInput/notices';
import { estimateTokens } from '../../domain/modelInput/tokens';
import { sortToolsById } from '../../domain/modelInput/tools';
import type { Skill } from '../ports/extensions';
import type { ToolLoadingRecord } from '../ports/RunObserver';
import type { ToolOutput, ValidationResult } from '../ports/ToolGateway';
import type { ToolLoadingOptions } from '../types';
import { UPDATE_PLAN_TOOL_ID } from './plan';
import { READ_CURRENT_PAGE_TOOL_ID } from './readCurrentPage';
import { LOAD_SKILL_TOOL_ID } from './skills';

/**
 * Built-in read-only tool id that inspects tool sources or activates on-demand
 * tools into native model tools for subsequent steps.
 *
 * @public
 */
export const LOAD_TOOLS_TOOL_ID = 'load_tools';

/** Default maximum number of dynamically revealed tools kept in native `tools`. */
export const DEFAULT_MAX_LOADED_TOOLS = 40;

/** Default maximum character length for `load_tools` and `load_skill` overflow outputs. */
export const DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS = 8000;

/** Token cap for the on-demand tool directory (excluding custom prompt text). */
export const TOOL_DIRECTORY_MAX_TOKENS = 2000;

/** Maximum tool count for a source to be activated directly by prefix. */
export const SMALL_SOURCE_AUTO_ACTIVATE_LIMIT = 10;

/** Maximum number of ids accepted in one `load_tools` call. */
export const MAX_LOAD_TOOLS_IDS = 10;

const LOAD_TOOLS_SCHEMA_HASH = 'builtin:load_tools:v1';
const SAFE_DIRECTORY_NAME = /^[A-Za-z0-9_.:/-]{1,64}$/;
const MAX_SUMMARY_CHARS = 120;
const MAX_SUGGESTIONS = 5;

/** Fixed built-in tool ids that stay natively loaded and are never placed in the directory. */
export const FIXED_BUILT_IN_TOOL_IDS: ReadonlySet<string> = new Set([
  LOAD_SKILL_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
]);

/** Returns the source prefix before the first `:`, or the whole id when none is present. */
export function sourceOfToolId(toolId: string): string {
  const colon = toolId.indexOf(':');
  return colon > 0 ? toolId.slice(0, colon) : toolId;
}

/** Returns the tool short name after the first `:`, or the whole id when none is present. */
export function shortNameOfToolId(toolId: string): string {
  const colon = toolId.indexOf(':');
  return colon > 0 ? toolId.slice(colon + 1) : toolId;
}

/**
 * Builds the `ToolDescriptor` for the built-in `load_tools` tool. It is
 * `readOnly: true`, so default policy offers and runs it with `allow`.
 *
 * @public
 */
export function loadToolsDescriptor(): ToolDescriptor {
  return {
    id: LOAD_TOOLS_TOOL_ID,
    title: 'Load tools',
    description:
      'Inspect available tool sources or activate on-demand tools into your native tools by exact tool id, unique short name, source prefix, or "*".',
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: MAX_LOAD_TOOLS_IDS,
          description:
            'Tool ids, unique short names, source prefixes, or "*" to list all available sources.',
        },
      },
      required: ['ids'],
      additionalProperties: false,
    },
    schemaHash: LOAD_TOOLS_SCHEMA_HASH,
    readOnly: true,
  };
}

/** Validates `{ ids }` input for `load_tools`. */
export function validateLoadToolsInput(input: JsonObject): ValidationResult {
  for (const key of Object.keys(input)) {
    if (key !== 'ids') {
      return {
        valid: false,
        message: `Unexpected property '${key}' in load_tools input.`,
      };
    }
  }
  const { ids } = input;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > MAX_LOAD_TOOLS_IDS
  ) {
    return {
      valid: false,
      message: `load_tools requires "ids" to be an array of 1 to ${MAX_LOAD_TOOLS_IDS} non-empty strings.`,
    };
  }
  for (const entry of ids) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      return {
        valid: false,
        message: 'Every entry in load_tools "ids" must be a non-empty string.',
      };
    }
  }
  return { valid: true };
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
 * Fixed built-ins (`load_skill`, `update_plan`, `load_tools`) and tools matched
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

type SourceGroup = {
  source: string;
  tools: ToolDescriptor[];
  coveringSkillIds: string[];
  allHaveSummary: boolean;
  level: 'skill' | 1 | 2 | 3;
};

/**
 * Builds the static on-demand tool directory block placed in the system prefix.
 *
 * - Depends only on the static `onDemand` set, active skills, hints, and prompt
 *   overrides — never on which tools have been revealed — so the system prefix
 *   stays character-identical across steps of a run.
 * - Compresses any source whose on-demand tools are fully covered by active
 *   skills into a single `prefer load_skill(...)` line.
 * - Degrades non-skill sources across 3 levels (summaries -> names -> counts),
 *   largest source first (ties by source id), to stay within 2,000 tokens
 *   excluding custom prompt text.
 * - Filters unsafe external tool names out of Level 2 listings.
 */
export function buildToolDirectory(options: {
  onDemand: readonly ToolDescriptor[];
  skills: readonly Skill[];
  matchToolPattern: (pattern: string, toolId: string) => boolean;
  hints?: Readonly<Record<string, string>>;
  prompts?: Pick<PromptOverrides, 'toolDirectoryUsage' | 'toolDirectoryNotice'>;
}): string {
  const { onDemand, skills, matchToolPattern, hints, prompts } = options;
  if (onDemand.length === 0) return '';

  const usageLine = prompts?.toolDirectoryUsage ?? TOOL_DIRECTORY_USAGE;
  const noticeLine =
    prompts?.toolDirectoryNotice === false
      ? undefined
      : prompts?.toolDirectoryNotice ?? TOOL_DIRECTORY_NOTICE;
  const headerLines = [
    usageLine,
    ...(noticeLine !== undefined && noticeLine.length > 0 ? [noticeLine] : []),
  ];
  const header = headerLines.join('\n');

  // Custom operator prompt text does not eat into the 2,000-token directory cap.
  const defaultHeaderTokens = estimateTokens(
    `${TOOL_DIRECTORY_USAGE}\n${TOOL_DIRECTORY_NOTICE}\n\n`,
  );
  const bodyBudget = Math.max(
    1,
    TOOL_DIRECTORY_MAX_TOKENS - defaultHeaderTokens,
  );

  const grouped = groupBySource(onDemand);
  const skillsWithTools = skills.filter(
    skill => skill.tools !== undefined && skill.tools.length > 0,
  );

  const groups: SourceGroup[] = grouped.map(({ source, tools }) => {
    const coveringSkillIds = findCoveringSkillIds(
      tools,
      skillsWithTools,
      matchToolPattern,
    );
    const allHaveSummary = tools.every(
      tool =>
        typeof tool.summary === 'string' && tool.summary.trim().length > 0,
    );
    let level: SourceGroup['level'] = 2;
    if (coveringSkillIds.length > 0) {
      level = 'skill';
    } else if (allHaveSummary) {
      level = 1;
    }
    return {
      source,
      tools,
      coveringSkillIds,
      allHaveSummary,
      level,
    };
  });

  while (estimateTokens(renderGroups(groups, hints)) > bodyBudget) {
    let candidate: SourceGroup | undefined;
    for (const group of groups) {
      if (group.level === 'skill' || group.level === 3) continue;
      if (
        !candidate ||
        group.tools.length > candidate.tools.length ||
        (group.tools.length === candidate.tools.length &&
          compareIds(group.source, candidate.source) < 0)
      ) {
        candidate = group;
      }
    }
    if (!candidate) break;
    candidate.level = candidate.level === 1 ? 2 : 3;
  }

  let body = renderGroups(groups, hints);
  if (estimateTokens(body) > bodyBudget) {
    body = truncateDirectoryBlocks(
      groups.map(group => renderGroup(group, hints)),
      bodyBudget,
    );
  }

  return body.length > 0 ? `${header}\n\n${body}` : header;
}

function groupBySource(
  tools: readonly ToolDescriptor[],
): { source: string; tools: ToolDescriptor[] }[] {
  const bySource = new Map<string, ToolDescriptor[]>();
  for (const tool of sortToolsById(tools)) {
    const source = sourceOfToolId(tool.id);
    const list = bySource.get(source);
    if (list) list.push(tool);
    else bySource.set(source, [tool]);
  }
  return [...bySource.entries()]
    .sort(([a], [b]) => compareIds(a, b))
    .map(([source, list]) => ({ source, tools: list }));
}

function findCoveringSkillIds(
  tools: readonly ToolDescriptor[],
  skills: readonly Skill[],
  matchToolPattern: (pattern: string, toolId: string) => boolean,
): string[] {
  if (skills.length === 0 || tools.length === 0) return [];
  const matchingSkills = new Set<string>();
  for (const tool of tools) {
    let covered = false;
    for (const skill of skills) {
      if (skill.tools?.some(pattern => matchToolPattern(pattern, tool.id))) {
        covered = true;
        matchingSkills.add(skill.id);
      }
    }
    if (!covered) return [];
  }
  return skills.map(skill => skill.id).filter(id => matchingSkills.has(id));
}

function renderGroups(
  groups: readonly SourceGroup[],
  hints?: Readonly<Record<string, string>>,
): string {
  return groups.map(group => renderGroup(group, hints)).join('\n');
}

function renderGroup(
  group: SourceGroup,
  hints?: Readonly<Record<string, string>>,
): string {
  const sourceHint = cleanHint(hints?.[group.source]);
  const sourceHeader = sourceHint
    ? `${group.source} (${sourceHint})`
    : group.source;
  const count = group.tools.length;
  const toolWord = count === 1 ? 'tool' : 'tools';

  if (group.level === 'skill') {
    const skillArgs = group.coveringSkillIds
      .map(id => JSON.stringify(id))
      .join(', ');
    return `${sourceHeader} (${count} ${toolWord}; prefer load_skill(${skillArgs}))`;
  }

  if (group.level === 1) {
    const lines = [sourceHeader];
    for (const tool of group.tools) {
      const summary = truncateInline(tool.summary ?? '', MAX_SUMMARY_CHARS);
      const toolHint = cleanHint(hints?.[tool.id]);
      const suffix = toolHint ? ` (${toolHint})` : '';
      lines.push(`- ${tool.id}: ${summary}${suffix}`);
    }
    return lines.join('\n');
  }

  if (group.level === 2) {
    if (group.tools.length === 1 && !group.tools[0].id.includes(':')) {
      const [only] = group.tools;
      const safeName = SAFE_DIRECTORY_NAME.test(only.id);
      if (safeName) {
        const hint = cleanHint(hints?.[only.id]) ?? sourceHint;
        return hint ? `${only.id} (${hint})` : only.id;
      }
      return `${sourceHeader} (1 tool): call \`load_tools\` with ${JSON.stringify(
        group.source,
      )} to list it.`;
    }
    const listedNames: string[] = [];
    let omittedCount = 0;
    for (const tool of group.tools) {
      const shortName = shortNameOfToolId(tool.id);
      if (!SAFE_DIRECTORY_NAME.test(shortName)) {
        omittedCount++;
        continue;
      }
      const toolHint = cleanHint(hints?.[tool.id]);
      listedNames.push(toolHint ? `${shortName} (${toolHint})` : shortName);
    }
    if (listedNames.length === 0) {
      return `${sourceHeader} (${count} ${toolWord}): call \`load_tools\` with ${JSON.stringify(
        group.source,
      )} to list them.`;
    }
    const omittedSuffix =
      omittedCount > 0 ? ` (+${omittedCount} more via load_tools)` : '';
    return `${sourceHeader}: ${listedNames.join(', ')}${omittedSuffix}`;
  }

  return `${sourceHeader} (${count} ${toolWord}): call \`load_tools\` with ${JSON.stringify(
    group.source,
  )} to list them.`;
}

function truncateDirectoryBlocks(
  blocks: readonly string[],
  budgetTokens: number,
): string {
  const kept: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const remaining = blocks.length - (i + 1);
    const suffix =
      remaining > 0
        ? `... (${remaining} more ${
            remaining === 1 ? 'source' : 'sources'
          }; call \`load_tools\` with ["*"] to list all sources.)`
        : undefined;
    const candidate = [...kept, blocks[i], ...(suffix ? [suffix] : [])].join(
      '\n',
    );
    if (estimateTokens(candidate) <= budgetTokens) {
      kept.push(blocks[i]);
    } else {
      break;
    }
  }
  const omitted = blocks.length - kept.length;
  if (omitted > 0) {
    kept.push(
      `... (${omitted} more ${
        omitted === 1 ? 'source' : 'sources'
      }; call \`load_tools\` with ["*"] to list all sources.)`,
    );
  }
  return kept.join('\n');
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

  const maxCount = Math.max(
    1,
    Math.floor(options?.maxLoadedTools ?? DEFAULT_MAX_LOADED_TOOLS),
  );
  const tokenCap = Math.floor(budget.tokenBudget * 0.3);
  const singleToolCap = Math.floor(budget.tokenBudget * 0.5);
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

  const enforceLimits = () => {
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
      totalTokens -= tokensOf(victimId);
    }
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
      .sort(compareIds);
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
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return [];
  }
  const record = output as Record<string, unknown>;
  if (toolId === LOAD_SKILL_TOOL_ID) {
    return readIdList(record.activatedTools);
  }
  if (toolId === LOAD_TOOLS_TOOL_ID) {
    return readIdList(record.activated);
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
      typeof entry === 'object' &&
      entry !== null &&
      !Array.isArray(entry) &&
      typeof (entry as Record<string, unknown>).id === 'string'
    ) {
      const id = (entry as Record<string, unknown>).id as string;
      if (id.length > 0) ids.push(id);
    }
  }
  return ids;
}

/**
 * Computes `activatedTools` or `overflowTools` for `executeLoadSkill` when
 * progressive tool loading is active and the skill declares `tools`.
 */
export function resolveSkillToolActivation(options: {
  skill: Skill;
  offered: readonly ToolDescriptor[];
  policy: PolicySettings;
  budget: ContextBudget;
  toolLoading?: ToolLoadingOptions;
}):
  | { kind: 'none' }
  | { kind: 'activated'; activatedTools: string[] }
  | { kind: 'overflow'; overflowTools: string[]; note: string } {
  const { skill, offered, policy, budget, toolLoading } = options;
  if (!toolLoading || !skill.tools || skill.tools.length === 0) {
    return { kind: 'none' };
  }
  if (decidePolicy(loadToolsDescriptor(), policy) === 'deny') {
    return { kind: 'none' };
  }
  const partition = partitionToolsForLoading(offered, toolLoading);
  if (!partition.active) {
    return { kind: 'none' };
  }

  const candidates = partition.onDemand.filter(tool =>
    skill.tools!.some(pattern =>
      toolLoading.matchToolPattern(pattern, tool.id),
    ),
  );
  if (candidates.length === 0) {
    return { kind: 'none' };
  }

  const maxLoaded = Math.max(
    1,
    Math.floor(toolLoading.maxLoadedTools ?? DEFAULT_MAX_LOADED_TOOLS),
  );
  const tokenCap = Math.floor(budget.tokenBudget * 0.3);
  const singleToolCap = Math.floor(budget.tokenBudget * 0.5);
  const candidatesTokens = candidates.reduce(
    (sum, tool) => sum + estimateTokens(JSON.stringify(tool)),
    0,
  );
  const withinTokenCap =
    candidatesTokens <= tokenCap ||
    (candidates.length === 1 && candidatesTokens <= singleToolCap);

  if (candidates.length <= maxLoaded && withinTokenCap) {
    return {
      kind: 'activated',
      activatedTools: candidates.map(tool => tool.id),
    };
  }

  const maxChars = effectiveOutputCharCap(budget, toolLoading);
  const allIds = candidates.map(tool => tool.id);
  const kept: string[] = [];
  let usedChars = 2; // "[]"
  for (const id of allIds) {
    const entryChars = JSON.stringify(id).length + (kept.length > 0 ? 1 : 0);
    if (usedChars + entryChars > maxChars && kept.length > 0) {
      break;
    }
    kept.push(id);
    usedChars += entryChars;
  }
  const remaining = allIds.length - kept.length;
  const truncationNote = remaining > 0 ? ` (${remaining} more omitted)` : '';
  return {
    kind: 'overflow',
    overflowTools: kept,
    note: `This skill matches ${allIds.length} tools, which exceeds the single-load limit. Call \`load_tools\` with the specific tool ids you need from \`overflowTools\`${truncationNote}.`,
  };
}

/**
 * Executes the built-in `load_tools` call against the currently offered tools.
 */
export function executeLoadTools(
  call: ToolCallItem,
  options: {
    offered: readonly ToolDescriptor[];
    activeSkills: readonly Skill[];
    policy: PolicySettings;
    budget: ContextBudget;
    toolLoading?: ToolLoadingOptions;
  },
): ToolOutput {
  const validation = validateLoadToolsInput(call.input);
  if (!validation.valid) {
    return { status: 'error', message: validation.message };
  }
  const rawIds = call.input.ids as string[];
  const { offered, activeSkills, policy, budget, toolLoading } = options;

  const nonBuiltInOffered = sortToolsById(
    offered.filter(tool => !FIXED_BUILT_IN_TOOL_IDS.has(tool.id)),
  );
  const byId = new Map(nonBuiltInOffered.map(tool => [tool.id, tool]));
  const bySource = new Map<string, ToolDescriptor[]>();
  const byShortName = new Map<string, ToolDescriptor[]>();
  for (const tool of nonBuiltInOffered) {
    const source = sourceOfToolId(tool.id);
    const list = bySource.get(source);
    if (list) list.push(tool);
    else bySource.set(source, [tool]);

    if (tool.id.includes(':')) {
      const shortName = shortNameOfToolId(tool.id);
      const shortList = byShortName.get(shortName);
      if (shortList) shortList.push(tool);
      else byShortName.set(shortName, [tool]);
    }
  }

  const activatedMap = new Map<string, ToolDescriptor>();
  const listedDetailed: Record<string, { id: string; description: string }[]> =
    {};
  const notFound: string[] = [];
  const notFoundSeen = new Set<string>();
  const suggestions: Record<string, string[]> = {};
  let includeSources = false;

  const addNotFound = (
    query: string,
    preferred?: readonly ToolDescriptor[],
  ) => {
    if (notFoundSeen.has(query)) return;
    notFoundSeen.add(query);
    notFound.push(query);
    const suggested = suggestToolIds(query, nonBuiltInOffered, preferred);
    if (suggested.length > 0) {
      suggestions[query] = suggested;
    }
  };

  for (const rawEntry of rawIds) {
    const query = rawEntry.trim();
    if (query === '*') {
      includeSources = true;
      continue;
    }

    const exact = byId.get(query);
    if (exact) {
      activatedMap.set(exact.id, exact);
      continue;
    }

    const shortMatches = byShortName.get(query);
    if (shortMatches && shortMatches.length === 1) {
      activatedMap.set(shortMatches[0].id, shortMatches[0]);
      continue;
    }
    if (shortMatches && shortMatches.length > 1) {
      addNotFound(query, shortMatches);
      continue;
    }

    const sourceMatches = bySource.get(query);
    if (sourceMatches && sourceMatches.length > 0) {
      if (sourceMatches.length <= SMALL_SOURCE_AUTO_ACTIVATE_LIMIT) {
        for (const tool of sourceMatches) {
          activatedMap.set(tool.id, tool);
        }
      } else if (!listedDetailed[query]) {
        listedDetailed[query] = sourceMatches.map(tool => ({
          id: tool.id,
          description: truncateInline(
            tool.summary ?? tool.description,
            MAX_SUMMARY_CHARS,
          ),
        }));
      }
      continue;
    }

    addNotFound(query);
  }

  const activatedList = sortToolsById([...activatedMap.values()]);
  const activatedIds = activatedList.map(tool => tool.id);
  const activatedToolsMeta = activatedList.map(tool => {
    const alreadyAvailable =
      !toolLoading || toolLoading.isAlwaysLoaded(tool.id);
    const approvalRequired = decidePolicy(tool, policy) === 'ask';
    return {
      id: tool.id,
      ...(tool.title !== undefined && tool.title.trim().length > 0
        ? { title: normalizeInline(tool.title) }
        : {}),
      ...(approvalRequired ? { needsApproval: true } : {}),
      ...(alreadyAvailable ? { alreadyAvailable: true } : {}),
    };
  });

  const payload: JsonObject = {
    activated: activatedIds,
    ...(activatedToolsMeta.length > 0 ? { tools: activatedToolsMeta } : {}),
  };

  if (includeSources) {
    const skillsWithTools = activeSkills.filter(
      skill => skill.tools !== undefined && skill.tools.length > 0,
    );
    const sources = [...bySource.entries()]
      .sort(([a], [b]) => compareIds(a, b))
      .map(([source, tools]) => {
        const hint = cleanHint(toolLoading?.hints?.[source]);
        const matchingSkills =
          toolLoading && skillsWithTools.length > 0
            ? skillsWithTools
                .filter(skill =>
                  tools.some(tool =>
                    skill.tools!.some(pattern =>
                      toolLoading.matchToolPattern(pattern, tool.id),
                    ),
                  ),
                )
                .map(skill => skill.id)
            : [];
        return {
          source,
          count: tools.length,
          ...(hint !== undefined ? { hint } : {}),
          ...(matchingSkills.length > 0 ? { skills: matchingSkills } : {}),
        };
      });
    payload.sources = sources;
  }

  const listedSources = Object.keys(listedDetailed).sort(compareIds);
  if (listedSources.length > 0) {
    const listed: Record<
      string,
      { id: string; description: string }[] | string[]
    > = {};
    for (const source of listedSources) {
      listed[source] = listedDetailed[source];
    }
    payload.listed = listed;
  }

  if (notFound.length > 0) {
    payload.notFound = notFound;
    if (Object.keys(suggestions).length > 0) {
      payload.suggestions = suggestions;
    }
  }

  const maxChars = effectiveOutputCharCap(budget, toolLoading);
  if (listedSources.length > 0 && JSON.stringify(payload).length > maxChars) {
    // Auto-degrade large listings from { id, description } objects to plain id arrays
    // so the model receives the complete id list instead of looping on truncated chunks.
    const listedPlain: Record<string, string[]> = {};
    for (const source of listedSources) {
      listedPlain[source] = listedDetailed[source].map(entry => entry.id);
    }
    payload.listed = listedPlain;

    if (JSON.stringify(payload).length > maxChars) {
      const listedTruncated: Record<
        string,
        { shown: number; total: number; remaining: number }
      > = {};
      const totals = new Map(
        listedSources.map(source => [source, listedPlain[source].length]),
      );
      while (JSON.stringify(payload).length > maxChars) {
        let largest: string | undefined;
        let largestLen = 1;
        for (const source of listedSources) {
          if (listedPlain[source].length > largestLen) {
            largestLen = listedPlain[source].length;
            largest = source;
          }
        }
        if (!largest) break;
        const arr = listedPlain[largest];
        const dropCount = Math.max(1, Math.ceil((arr.length - 1) / 4));
        arr.splice(Math.max(1, arr.length - dropCount));
        const total = totals.get(largest) ?? arr.length;
        listedTruncated[largest] = {
          shown: arr.length,
          total,
          remaining: total - arr.length,
        };
        payload.listedTruncated = listedTruncated;
      }
      if (Object.keys(listedTruncated).length > 0) {
        payload.note =
          'Some source listings were truncated to fit the output limit. Call `load_tools` with specific tool ids to activate them.';
      }
    }
  }

  return {
    status: 'ok',
    output: payload,
  };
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
  return [...ids].sort(compareIds);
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

function effectiveOutputCharCap(
  budget: ContextBudget,
  toolLoading?: Pick<ToolLoadingOptions, 'maxLoadToolsOutputChars'>,
): number {
  const configured =
    toolLoading?.maxLoadToolsOutputChars ?? DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS;
  const budgetCap = Math.max(200, Math.floor(budget.tokenBudget * 0.1) * 4);
  return Math.max(200, Math.min(configured, budgetCap));
}

function suggestToolIds(
  query: string,
  offered: readonly ToolDescriptor[],
  preferred?: readonly ToolDescriptor[],
): string[] {
  if (preferred && preferred.length > 0) {
    return sortToolsById(preferred)
      .slice(0, MAX_SUGGESTIONS)
      .map(tool => tool.id);
  }
  const q = query.toLowerCase();
  const qTokens = tokenize(q);
  const scored: { id: string; score: number; distance: number }[] = [];

  for (const tool of offered) {
    const idLower = tool.id.toLowerCase();
    const shortLower = shortNameOfToolId(tool.id).toLowerCase();
    let score = 5;
    const distance = Math.min(
      levenshtein(q, idLower),
      levenshtein(q, shortLower),
    );
    if (idLower === q || shortLower === q) {
      score = 0;
    } else if (
      idLower.includes(q) ||
      shortLower.includes(q) ||
      q.includes(shortLower)
    ) {
      score = 1;
    } else {
      const toolTokens = tokenize(idLower);
      const overlap = qTokens.filter(token =>
        toolTokens.includes(token),
      ).length;
      if (overlap > 0) {
        score = 2 - Math.min(0.9, overlap * 0.2);
      } else if (distance <= Math.max(3, Math.ceil(q.length * 0.5))) {
        score = 3;
      } else {
        continue;
      }
    }
    scored.push({ id: tool.id, score, distance });
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.distance !== b.distance) return a.distance - b.distance;
    return compareIds(a.id, b.id);
  });
  return scored.slice(0, MAX_SUGGESTIONS).map(entry => entry.id);
}

function tokenize(value: string): string[] {
  return value.split(/[^a-z0-9]+/).filter(token => token.length > 0);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

function cleanHint(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = normalizeInline(value);
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function truncateInline(value: string, maxChars: number): string {
  const normalized = normalizeInline(value);
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
