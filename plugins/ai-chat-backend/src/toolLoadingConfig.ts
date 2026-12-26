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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
} from '@kwkevinchan/ai-chat-harness';
import { PROPOSE_DELEGATION_TOOL_ID } from './application/delegation/ProposeDelegationToolGateway';
import type { Logger } from './application/ports';
import {
  DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS,
  DEFAULT_MAX_LOADED_TOOLS,
  DEFAULT_TOOL_LOADING_SETTINGS,
  resolveToolLoadingOptions,
  type ToolLoadingOverride,
  type ToolLoadingSettings,
} from './application/toolLoading';
import { matchesActionPattern } from './domain/toolset';

export {
  DEFAULT_MAX_LOAD_TOOLS_OUTPUT_CHARS,
  DEFAULT_MAX_LOADED_TOOLS,
  DEFAULT_TOOL_LOADING_SETTINGS,
  resolveToolLoadingOptions,
  type ToolLoadingOverride,
  type ToolLoadingSettings,
};

export const MIN_MAX_LOADED_TOOLS = 1;
export const MAX_MAX_LOADED_TOOLS = 200;
export const MAX_TOOL_LOADING_HINT_CHARS = 100;
export const MAX_TOOL_LOADING_PATTERN_CHARS = 200;

function sourceOfToolId(toolId: string): string {
  const colon = toolId.indexOf(':');
  return colon > 0 ? toolId.slice(0, colon) : toolId;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPatternArray(
  raw: unknown,
  path: string,
): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new InputError(`${path} must be an array of non-empty strings`);
  }
  const result: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry !== 'string') {
      throw new InputError(`${path}[${i}] must be a non-empty string`);
    }
    if (entry.includes('\u0000')) {
      throw new InputError(`${path}[${i}] must not contain NUL characters`);
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      throw new InputError(`${path}[${i}] must be a non-empty string`);
    }
    if (trimmed.length > MAX_TOOL_LOADING_PATTERN_CHARS) {
      throw new InputError(
        `${path}[${i}] must be at most ${MAX_TOOL_LOADING_PATTERN_CHARS} characters, got ${trimmed.length}`,
      );
    }
    result.push(trimmed);
  }
  return result;
}

function readMaxLoadedTools(raw: unknown, path: string): number | undefined {
  if (raw === undefined) return undefined;
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < MIN_MAX_LOADED_TOOLS ||
    raw > MAX_MAX_LOADED_TOOLS
  ) {
    throw new InputError(
      `${path} must be an integer from ${MIN_MAX_LOADED_TOOLS} to ${MAX_MAX_LOADED_TOOLS}, got ${String(
        raw,
      )}`,
    );
  }
  return raw;
}

function readHints(
  raw: unknown,
  path: string,
): Readonly<Record<string, string>> {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    throw new InputError(`${path} must map tool or source ids to strings`);
  }
  const out: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || trimmedKey.includes('\u0000')) {
      throw new InputError(`${path}: hint key must be a non-empty string`);
    }
    if (typeof value !== 'string') {
      throw new InputError(`${path}.${key} must be a non-empty string`);
    }
    if (value.includes('\u0000')) {
      throw new InputError(`${path}.${key} must not contain NUL characters`);
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new InputError(`${path}.${key} must be a non-empty string`);
    }
    if (trimmed.length > MAX_TOOL_LOADING_HINT_CHARS) {
      throw new InputError(
        `${path}.${key} must be at most ${MAX_TOOL_LOADING_HINT_CHARS} characters, got ${trimmed.length}`,
      );
    }
    out[trimmedKey] = trimmed;
  }
  return out;
}

/** Reads `aiChat.toolLoading` with defaults. */
export function readToolLoadingSettings(config: Config): ToolLoadingSettings {
  const raw = config.getOptional('toolLoading');
  if (raw === undefined) {
    return DEFAULT_TOOL_LOADING_SETTINGS;
  }
  if (!isPlainObject(raw)) {
    throw new InputError('aiChat.toolLoading must be an object');
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'alwaysLoad' && key !== 'hints' && key !== 'maxLoadedTools') {
      throw new InputError(
        `aiChat.toolLoading.${key} is not a setting; use alwaysLoad, hints, or maxLoadedTools`,
      );
    }
  }
  return {
    alwaysLoad:
      readPatternArray(raw.alwaysLoad, 'aiChat.toolLoading.alwaysLoad') ?? [],
    hints: readHints(raw.hints, 'aiChat.toolLoading.hints'),
    maxLoadedTools:
      readMaxLoadedTools(
        raw.maxLoadedTools,
        'aiChat.toolLoading.maxLoadedTools',
      ) ?? DEFAULT_MAX_LOADED_TOOLS,
  };
}

/** Reads per-model `toolLoading` overrides at `aiChat.<modelKey>.toolLoading`. */
export function readModelToolLoadingOverride(
  config: Config,
  modelKey: string,
): ToolLoadingOverride | undefined {
  const raw = config.getOptional(`${modelKey}.toolLoading`);
  if (raw === undefined) return undefined;
  const path = `aiChat.${modelKey}.toolLoading`;
  if (!isPlainObject(raw)) {
    throw new InputError(`${path} must be an object`);
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'alwaysLoad' && key !== 'maxLoadedTools') {
      throw new InputError(
        `${path}.${key} is not a setting; use alwaysLoad or maxLoadedTools`,
      );
    }
  }
  const alwaysLoad = readPatternArray(raw.alwaysLoad, `${path}.alwaysLoad`);
  const maxLoadedTools = readMaxLoadedTools(
    raw.maxLoadedTools,
    `${path}.maxLoadedTools`,
  );
  if (alwaysLoad === undefined && maxLoadedTools === undefined) {
    return undefined;
  }
  return {
    ...(alwaysLoad !== undefined && { alwaysLoad }),
    ...(maxLoadedTools !== undefined && { maxLoadedTools }),
  };
}

const BUILT_IN_MATCHABLE_TOOL_IDS: readonly string[] = [
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  PROPOSE_DELEGATION_TOOL_ID,
];

export type ConfiguredPatternEntry = {
  configPath: string;
  pattern: string;
};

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
      ...BUILT_IN_MATCHABLE_TOOL_IDS,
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
