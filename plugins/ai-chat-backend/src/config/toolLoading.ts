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
  DEFAULT_MAX_LOADED_TOOLS,
  DEFAULT_TOOL_LOADING_SETTINGS,
  type ToolLoadingOverride,
  type ToolLoadingSettings,
} from '../application/toolLoading';
import { isPlainObject, rejectUnknownKeys, trimmedText } from './readers';

const MIN_MAX_LOADED_TOOLS = 1;
const MAX_MAX_LOADED_TOOLS = 200;
const MAX_TOOL_LOADING_HINT_CHARS = 100;
const MAX_TOOL_LOADING_PATTERN_CHARS = 200;

/** Reads `aiChat.toolLoading` with defaults. */
export function readToolLoadingSettings(config: Config): ToolLoadingSettings {
  const raw = config.getOptional('toolLoading');
  if (raw === undefined) {
    return DEFAULT_TOOL_LOADING_SETTINGS;
  }
  if (!isPlainObject(raw)) {
    throw new InputError('aiChat.toolLoading must be an object');
  }
  rejectUnknownKeys(raw, 'aiChat.toolLoading', [
    'alwaysLoad',
    'hints',
    'maxLoadedTools',
  ]);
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
  rejectUnknownKeys(raw, path, ['alwaysLoad', 'maxLoadedTools']);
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
    result.push(
      trimmedText(entry, `${path}[${i}]`, MAX_TOOL_LOADING_PATTERN_CHARS),
    );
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
    out[trimmedKey] = trimmedText(
      value,
      `${path}.${key}`,
      MAX_TOOL_LOADING_HINT_CHARS,
    );
  }
  return out;
}
