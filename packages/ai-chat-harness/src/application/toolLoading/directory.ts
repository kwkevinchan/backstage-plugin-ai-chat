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

import type { PromptOverrides, ToolDescriptor } from '../../domain';
import {
  noticeOf,
  TOOL_DIRECTORY_NOTICE,
  TOOL_DIRECTORY_USAGE,
} from '../../domain/modelInput/notices';
import { estimateTokens } from '../../domain/modelInput/tokens';
import { compareStrings, sortToolsById } from '../../domain/modelInput/tools';
import type { Skill } from '../ports/extensions';
import {
  cleanHint,
  MAX_SUMMARY_CHARS,
  shortNameOfToolId,
  sourceOfToolId,
  truncateInline,
} from './toolText';

/** Token cap for the on-demand tool directory (excluding custom prompt text). */
export const TOOL_DIRECTORY_MAX_TOKENS = 2000;

const SAFE_DIRECTORY_NAME = /^[A-Za-z0-9_.:/-]{1,64}$/;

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
  const noticeLine = noticeOf(
    prompts?.toolDirectoryNotice,
    TOOL_DIRECTORY_NOTICE,
  );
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
          compareStrings(group.source, candidate.source) < 0)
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
    .sort(([a], [b]) => compareStrings(a, b))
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
