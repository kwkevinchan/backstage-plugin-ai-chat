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
  LIST_DELEGATION_WORKSPACES_TOOL_ID,
  PROPOSE_DELEGATION_TOOL_ID,
} from '../../application/delegation/ProposeDelegationToolGateway';
import type { Logger } from '../../application/ports';
import type {
  ToolLoadingOverride,
  ToolLoadingSettings,
} from '../../application/toolLoading';
import { BUILT_IN_TOOL_IDS, matchesActionPattern } from '../../domain/toolset';
import { CROSS_SESSION_TOOL_IDS } from '../../application/conversations/CrossSessionToolGateway';

type ConfiguredPatternEntry = {
  configPath: string;
  pattern: string;
};

function sourceOfToolId(toolId: string): string {
  const colon = toolId.indexOf(':');
  return colon > 0 ? toolId.slice(0, colon) : toolId;
}

/**
 * Checks configured `alwaysLoad` patterns and `hints` keys against raw
 * pre-filter tool listings (before toolset and policy filtering) and warns at
 * most once per process for any entry that matches no known tool.
 *
 * When a source fails or an MCP server is down, patterns/hints targeting that
 * unavailable source are skipped to avoid false warnings.
 */
export class ToolLoadingMissWarner {
  private readonly warned = new Set<string>();
  private readonly alwaysLoadEntries: readonly ConfiguredPatternEntry[];
  private readonly hintKeys: readonly string[];
  private actionsToolIds: readonly string[] | undefined;
  private mcpToolIds: readonly string[] | undefined;
  private failedMcpPrefixes: ReadonlySet<string> = new Set();

  constructor(
    private readonly options: {
      global: ToolLoadingSettings;
      modelOverrides?: ReadonlyMap<string, ToolLoadingOverride>;
      expectMcp: boolean;
      logger: Pick<Logger, 'warn'>;
    },
  ) {
    const entries: ConfiguredPatternEntry[] = [];
    for (const pattern of options.global.alwaysLoad) {
      if (pattern !== '*') {
        entries.push({
          configPath: 'aiChat.toolLoading.alwaysLoad',
          pattern,
        });
      }
    }
    if (options.modelOverrides) {
      for (const [modelId, override] of options.modelOverrides) {
        if (!override.alwaysLoad) continue;
        const base =
          modelId === 'default' ? 'aiChat.llm' : `aiChat.models.${modelId}`;
        for (const pattern of override.alwaysLoad) {
          if (pattern !== '*') {
            entries.push({
              configPath: `${base}.toolLoading.alwaysLoad`,
              pattern,
            });
          }
        }
      }
    }
    this.alwaysLoadEntries = entries;
    this.hintKeys = Object.keys(options.global.hints);
  }

  /** Records the raw pre-filter action ids returned by Backstage ActionsService. */
  reportActions(toolIds: readonly string[]): void {
    this.actionsToolIds = toolIds;
    this.evaluate();
  }

  /**
   * Records the raw pre-filter MCP tool ids along with prefixes of any MCP
   * servers that failed to respond on this listing.
   */
  reportMcp(
    toolIds: readonly string[],
    failedPrefixes: ReadonlySet<string>,
  ): void {
    this.mcpToolIds = toolIds;
    this.failedMcpPrefixes = failedPrefixes;
    this.evaluate();
  }

  private evaluate(): void {
    if (this.alwaysLoadEntries.length === 0 && this.hintKeys.length === 0) {
      return;
    }
    if (this.actionsToolIds === undefined) return;
    if (this.options.expectMcp && this.mcpToolIds === undefined) return;

    const knownIds: string[] = [
      ...this.actionsToolIds,
      ...(this.mcpToolIds ?? []),
      ...BUILT_IN_TOOL_IDS,
      PROPOSE_DELEGATION_TOOL_ID,
      LIST_DELEGATION_WORKSPACES_TOOL_ID,
      ...CROSS_SESSION_TOOL_IDS,
    ];

    for (const { configPath, pattern } of this.alwaysLoadEntries) {
      const warnKey = `${configPath}:${pattern}`;
      if (this.warned.has(warnKey)) continue;
      if (this.couldMatchFailedPrefix(pattern)) continue;
      if (!knownIds.some(id => matchesActionPattern(pattern, id))) {
        this.warned.add(warnKey);
        this.options.logger.warn(
          `${configPath} pattern "${pattern}" did not match any known tool`,
        );
      }
    }

    for (const key of this.hintKeys) {
      const warnKey = `aiChat.toolLoading.hints:${key}`;
      if (this.warned.has(warnKey)) continue;
      const prefix = sourceOfToolId(key);
      if (
        this.failedMcpPrefixes.has(key) ||
        this.failedMcpPrefixes.has(prefix)
      ) {
        continue;
      }
      if (!knownIds.some(id => id === key || sourceOfToolId(id) === key)) {
        this.warned.add(warnKey);
        this.options.logger.warn(
          `aiChat.toolLoading.hints key "${key}" did not match any known tool or source`,
        );
      }
    }
  }

  private couldMatchFailedPrefix(pattern: string): boolean {
    const colon = pattern.indexOf(':');
    const star = pattern.indexOf('*');
    for (const prefix of this.failedMcpPrefixes) {
      if (pattern === prefix) return true;
      if (colon > 0) {
        if (matchesActionPattern(pattern.slice(0, colon), prefix)) {
          return true;
        }
      } else if (star >= 0) {
        if (prefix.startsWith(pattern.slice(0, star))) {
          return true;
        }
      }
    }
    return false;
  }
}
