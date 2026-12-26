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
  type ContextBudget,
  type JsonObject,
  type PolicySettings,
  type ToolCallItem,
  type ToolDescriptor,
} from '../../domain';
import { compareStrings, sortToolsById } from '../../domain/modelInput/tools';
import { FIXED_BUILT_IN_TOOL_IDS, LOAD_TOOLS_TOOL_ID } from '../builtInToolIds';
import type { Skill } from '../ports/extensions';
import type { ToolOutput, ValidationResult } from '../ports/ToolGateway';
import type { ToolLoadingOptions } from '../types';
import {
  cleanHint,
  MAX_SUMMARY_CHARS,
  normalizeInline,
  shortNameOfToolId,
  sourceOfToolId,
  truncateInline,
} from './toolText';

/** Default maximum character length for `load_tools` and `load_skill` overflow outputs. */
const DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS = 8000;

/** Maximum tool count for a source to be activated directly by prefix. */
const SMALL_SOURCE_AUTO_ACTIVATE_LIMIT = 10;

/** Maximum number of ids accepted in one `load_tools` call. */
const MAX_LOAD_TOOLS_IDS = 10;

const LOAD_TOOLS_SCHEMA_HASH = 'builtin:load_tools:v1';
const MAX_SUGGESTIONS = 5;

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

/** The tools a `load_tools` call can name, by each way to name them. */
type ToolIndex = {
  tools: ToolDescriptor[];
  byId: Map<string, ToolDescriptor>;
  bySource: Map<string, ToolDescriptor[]>;
  byShortName: Map<string, ToolDescriptor[]>;
};

type ListedTool = { id: string; description: string };

/** What the ids of one `load_tools` call name. */
type FoundTools = {
  activated: ToolDescriptor[];
  /** The tools of each source that is too large to activate as a whole. */
  listed: Record<string, ListedTool[]>;
  notFound: string[];
  suggestions: Record<string, string[]>;
  /** The call has `*`: list every source. */
  includeSources: boolean;
};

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
  const { offered, activeSkills, policy, budget, toolLoading } = options;
  const index = indexTools(offered);
  const found = findTools(call.input.ids as string[], index);

  const payload: JsonObject = {
    activated: found.activated.map(tool => tool.id),
  };
  if (found.activated.length > 0) {
    payload.tools = found.activated.map(tool =>
      activatedToolOf(tool, policy, toolLoading),
    );
  }
  if (found.includeSources) {
    payload.sources = sourcesOf(index, activeSkills, toolLoading);
  }
  const listedSources = Object.keys(found.listed).sort(compareStrings);
  if (listedSources.length > 0) {
    payload.listed = Object.fromEntries(
      listedSources.map(source => [source, found.listed[source]]),
    );
  }
  if (found.notFound.length > 0) {
    payload.notFound = found.notFound;
    if (Object.keys(found.suggestions).length > 0) {
      payload.suggestions = found.suggestions;
    }
  }
  if (listedSources.length > 0) {
    shortenListings(
      payload,
      listedSources,
      found.listed,
      outputCharCapOf(budget, toolLoading),
    );
  }
  return { status: 'ok', output: payload };
}

function indexTools(offered: readonly ToolDescriptor[]): ToolIndex {
  const tools = sortToolsById(
    offered.filter(tool => !FIXED_BUILT_IN_TOOL_IDS.has(tool.id)),
  );
  const bySource = new Map<string, ToolDescriptor[]>();
  const byShortName = new Map<string, ToolDescriptor[]>();
  const add = (
    map: Map<string, ToolDescriptor[]>,
    key: string,
    tool: ToolDescriptor,
  ) => {
    const list = map.get(key);
    if (list) list.push(tool);
    else map.set(key, [tool]);
  };
  for (const tool of tools) {
    add(bySource, sourceOfToolId(tool.id), tool);
    if (tool.id.includes(':')) {
      add(byShortName, shortNameOfToolId(tool.id), tool);
    }
  }
  return {
    tools,
    byId: new Map(tools.map(tool => [tool.id, tool])),
    bySource,
    byShortName,
  };
}

/** Looks each id up: an exact id first, then a short name, then a source. */
function findTools(ids: readonly string[], index: ToolIndex): FoundTools {
  const activated = new Map<string, ToolDescriptor>();
  const listed: Record<string, ListedTool[]> = {};
  const notFound = new Set<string>();
  const suggestions: Record<string, string[]> = {};
  let includeSources = false;

  const addNotFound = (
    query: string,
    preferred?: readonly ToolDescriptor[],
  ) => {
    if (notFound.has(query)) return;
    notFound.add(query);
    const suggested = suggestToolIds(query, index.tools, preferred);
    if (suggested.length > 0) suggestions[query] = suggested;
  };

  for (const id of ids) {
    const query = id.trim();
    if (query === '*') {
      includeSources = true;
      continue;
    }
    const exact = index.byId.get(query);
    if (exact) {
      activated.set(exact.id, exact);
      continue;
    }
    const sameShortName = index.byShortName.get(query);
    if (sameShortName) {
      const [only, ...others] = sameShortName;
      if (others.length === 0) activated.set(only.id, only);
      else addNotFound(query, sameShortName);
      continue;
    }
    const ofSource = index.bySource.get(query);
    if (!ofSource) {
      addNotFound(query);
    } else if (ofSource.length <= SMALL_SOURCE_AUTO_ACTIVATE_LIMIT) {
      for (const tool of ofSource) activated.set(tool.id, tool);
    } else if (!listed[query]) {
      listed[query] = ofSource.map(tool => ({
        id: tool.id,
        description: truncateInline(
          tool.summary ?? tool.description,
          MAX_SUMMARY_CHARS,
        ),
      }));
    }
  }
  return {
    activated: sortToolsById([...activated.values()]),
    listed,
    notFound: [...notFound],
    suggestions,
    includeSources,
  };
}

function activatedToolOf(
  tool: ToolDescriptor,
  policy: PolicySettings,
  toolLoading?: ToolLoadingOptions,
): JsonObject {
  const alreadyAvailable = !toolLoading || toolLoading.isAlwaysLoaded(tool.id);
  return {
    id: tool.id,
    ...(tool.title !== undefined && tool.title.trim().length > 0
      ? { title: normalizeInline(tool.title) }
      : {}),
    ...(decidePolicy(tool, policy) === 'ask' ? { needsApproval: true } : {}),
    ...(alreadyAvailable ? { alreadyAvailable: true } : {}),
  };
}

/** Every source with its number of tools, its hint and the skills that use it. */
function sourcesOf(
  index: ToolIndex,
  skills: readonly Skill[],
  toolLoading?: ToolLoadingOptions,
): JsonObject[] {
  const usedBy = (skill: Skill, tools: readonly ToolDescriptor[]) =>
    toolLoading !== undefined &&
    tools.some(tool =>
      skill.tools?.some(pattern =>
        toolLoading.matchToolPattern(pattern, tool.id),
      ),
    );
  return [...index.bySource.entries()]
    .sort(([a], [b]) => compareStrings(a, b))
    .map(([source, tools]) => {
      const hint = cleanHint(toolLoading?.hints?.[source]);
      const matchingSkills = skills
        .filter(skill => usedBy(skill, tools))
        .map(skill => skill.id);
      return {
        source,
        count: tools.length,
        ...(hint !== undefined ? { hint } : {}),
        ...(matchingSkills.length > 0 ? { skills: matchingSkills } : {}),
      };
    });
}

/**
 * Makes `payload.listed` smaller while the output is over `maxChars`: first
 * only the ids, so the model still gets every id of a source, then fewer ids
 * of the largest source, with a note that says so.
 */
function shortenListings(
  payload: JsonObject,
  sources: readonly string[],
  detailed: Readonly<Record<string, ListedTool[]>>,
  maxChars: number,
): void {
  const tooLong = () => JSON.stringify(payload).length > maxChars;
  if (!tooLong()) return;

  const ids: Record<string, string[]> = {};
  for (const source of sources) {
    ids[source] = detailed[source].map(entry => entry.id);
  }
  payload.listed = ids;

  const truncated: Record<
    string,
    { shown: number; total: number; remaining: number }
  > = {};
  while (tooLong()) {
    let largest: string | undefined;
    let largestLength = 1;
    for (const source of sources) {
      if (ids[source].length > largestLength) {
        largestLength = ids[source].length;
        largest = source;
      }
    }
    if (!largest) break;
    const kept = ids[largest];
    const dropCount = Math.max(1, Math.ceil((kept.length - 1) / 4));
    kept.splice(Math.max(1, kept.length - dropCount));
    const total = detailed[largest].length;
    truncated[largest] = {
      shown: kept.length,
      total,
      remaining: total - kept.length,
    };
    payload.listedTruncated = truncated;
  }
  if (Object.keys(truncated).length > 0) {
    payload.note =
      'Some source listings were truncated to fit the output limit. Call `load_tools` with specific tool ids to activate them.';
  }
}

/** The most characters of the output of `load_tools`, and of the overflow of `load_skill`. */
export function outputCharCapOf(
  budget: ContextBudget,
  toolLoading?: Pick<ToolLoadingOptions, 'maxLoadToolsOutputChars'>,
): number {
  const configured =
    toolLoading?.maxLoadToolsOutputChars ?? DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS;
  const budgetCap = Math.max(200, Math.floor(budget.tokenBudget * 0.1) * 4);
  return Math.max(200, Math.min(configured, budgetCap));
}

/** The ids closest to `query`, for a tool that was not found. */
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
    return compareStrings(a.id, b.id);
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
