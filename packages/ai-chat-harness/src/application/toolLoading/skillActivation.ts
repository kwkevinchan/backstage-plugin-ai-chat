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
  type PolicySettings,
  type ToolDescriptor,
} from '../../domain';
import { estimateTokens } from '../../domain/modelInput/tokens';
import type { Skill } from '../ports/extensions';
import type { ToolLoadingOptions } from '../types';
import { loadToolsDescriptor, outputCharCapOf } from './loadTools';
import { partitionToolsForLoading, revealLimitsOf } from './revealedTools';

/** What loading a skill does with the tools the skill declares. */
export type SkillToolActivation =
  | { kind: 'none' }
  | { kind: 'activated'; activatedTools: string[] }
  | { kind: 'overflow'; overflowTools: string[]; note: string };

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
}): SkillToolActivation {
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

  const { maxCount, tokenCap, singleToolCap } = revealLimitsOf(
    budget,
    toolLoading,
  );
  const candidatesTokens = candidates.reduce(
    (sum, tool) => sum + estimateTokens(JSON.stringify(tool)),
    0,
  );
  const withinTokenCap =
    candidatesTokens <= tokenCap ||
    (candidates.length === 1 && candidatesTokens <= singleToolCap);

  if (candidates.length <= maxCount && withinTokenCap) {
    return {
      kind: 'activated',
      activatedTools: candidates.map(tool => tool.id),
    };
  }

  const maxChars = outputCharCapOf(budget, toolLoading);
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
