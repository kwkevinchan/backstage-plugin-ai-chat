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

import { InputError } from '@backstage/errors';
import type { Skill, SkillProvider } from '@kwkevinchan/ai-chat-harness';
import { assertExtensionId } from '../extensionId';

/** Maximum characters kept for a one-line skill description (D-22). */
export const MAX_SKILL_DESCRIPTION_CHARS = 1024;

/** Maximum number of tool patterns a skill may bind. */
export const MAX_SKILL_TOOL_PATTERNS = 50;

/** Maximum length in characters for each skill tool pattern. */
export const MAX_SKILL_TOOL_PATTERN_CHARS = 200;

/** Reserved built-in skill provider ids. */
export const BUILT_IN_SKILL_PROVIDER_IDS: readonly string[] = ['catalog'];

/**
 * Checks and collapses a skill description to one non-empty line within
 * {@link MAX_SKILL_DESCRIPTION_CHARS}.
 */
export function normalizeSkillDescription(
  value: unknown,
  path: string,
): string {
  if (typeof value !== 'string') {
    throw new InputError(`${path} must be a string`);
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) {
    throw new InputError(`${path} must not be empty`);
  }
  if (normalized.length > MAX_SKILL_DESCRIPTION_CHARS) {
    throw new InputError(
      `${path} must be at most ${MAX_SKILL_DESCRIPTION_CHARS} characters`,
    );
  }
  return normalized;
}

/**
 * Validates optional skill `tools` patterns: array of up to
 * {@link MAX_SKILL_TOOL_PATTERNS} non-empty strings, each at most
 * {@link MAX_SKILL_TOOL_PATTERN_CHARS} characters after trimming.
 */
export function normalizeSkillTools(
  value: unknown,
  path: string,
): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new InputError(`${path} must be an array of strings`);
  }
  if (value.length > MAX_SKILL_TOOL_PATTERNS) {
    throw new InputError(
      `${path} must contain at most ${MAX_SKILL_TOOL_PATTERNS} entries`,
    );
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    if (typeof entry !== 'string') {
      throw new InputError(`${path}[${i}] must be a string`);
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      throw new InputError(`${path}[${i}] must not be empty`);
    }
    if (trimmed.length > MAX_SKILL_TOOL_PATTERN_CHARS) {
      throw new InputError(
        `${path}[${i}] must be at most ${MAX_SKILL_TOOL_PATTERN_CHARS} characters`,
      );
    }
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

/** Validates a skill registered through `aiChatHarnessExtensionPoint.addSkill`. */
export function readExtensionSkill(value: unknown): Skill {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError('skill must be an object');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string') {
    throw new InputError('skill: id must be a string');
  }
  assertExtensionId(record.id, `skill ${record.id}`);
  const description = normalizeSkillDescription(
    record.description,
    `skill ${record.id}.description`,
  );
  const tools = normalizeSkillTools(record.tools, `skill ${record.id}.tools`);
  if (typeof record.load !== 'function') {
    throw new InputError(`skill ${record.id}: load must be a function`);
  }
  const load = record.load as Skill['load'];
  return {
    id: record.id,
    description,
    ...(tools ? { tools } : {}),
    load: ctx => load.call(value, ctx),
  };
}

/**
 * Validates a dynamic skill provider registered through
 * `aiChatHarnessExtensionPoint.addSkillProvider`.
 */
export function readExtensionSkillProvider(value: unknown): SkillProvider {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError('skill provider must be an object');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string') {
    throw new InputError('skill provider: id must be a string');
  }
  assertExtensionId(record.id, `skill provider ${record.id}`);
  if (BUILT_IN_SKILL_PROVIDER_IDS.includes(record.id)) {
    throw new InputError(
      `skill provider ${record.id}: the id is taken by a built-in provider`,
    );
  }
  if (typeof record.provide !== 'function') {
    throw new InputError(
      `skill provider ${record.id}: provide must be a function`,
    );
  }
  const provide = record.provide as SkillProvider['provide'];
  return {
    id: record.id,
    provide: ctx => provide.call(value, ctx),
  };
}
