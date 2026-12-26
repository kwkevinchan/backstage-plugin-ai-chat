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

import type { MemoryRecord } from './memory';

/**
 * Default maximum characters of core long-term memories pinned per call.
 *
 * @public
 */
export const DEFAULT_CORE_MAX_CHARS = 4000;

/**
 * Default number of short-term memories retrieved per step.
 *
 * @public
 */
export const DEFAULT_SHORT_TERM_SEARCH_LIMIT = 5;

/**
 * Maximum length (in characters) allowed for memory injection notices
 * (`aiChat.memory.personalNotice` and `aiChat.memory.repositoryNotice`).
 *
 * @internal
 */
export const MAX_MEMORY_NOTICE_CHARS = 500;

/**
 * Validates and trims an optional memory injection notice.
 *
 * @internal
 */
export function normalizeMemoryNotice(
  value: string | false | undefined,
  label: string,
): string | false | undefined {
  if (value === undefined || value === false) return value;
  if (value.includes('\u0000')) {
    throw new Error(`Invalid ${label}: must not contain NUL characters`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`Invalid ${label}: must be a non-empty string`);
  }
  if (trimmed.length > MAX_MEMORY_NOTICE_CHARS) {
    throw new Error(
      `Invalid ${label}: must be at most ${MAX_MEMORY_NOTICE_CHARS} characters`,
    );
  }
  return trimmed;
}

/** Reads the user of a Run from the principal of a step. */
export function extractUserRef(principal: unknown): string | undefined {
  if (!principal || typeof principal !== 'object') return undefined;
  const userRef = (principal as { userRef?: unknown }).userRef;
  return typeof userRef === 'string' && userRef.trim()
    ? userRef.trim()
    : undefined;
}

/**
 * Selects pinned core long-term memories (`pinned === true && kind === 'long_term'`)
 * sorted deterministically by `createdAt ASC, id ASC` that fit within
 * `maxChars`, matching the exact line format (`- <content>\n`) injected into
 * model context.
 *
 * @public
 */
export function selectCoreMemories(
  memories: readonly MemoryRecord[],
  maxChars: number,
): MemoryRecord[] {
  const pinnedCore = memories
    .filter(m => m.pinned && m.kind === 'long_term')
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
  const selected: MemoryRecord[] = [];
  let usedChars = 0;
  for (const mem of pinnedCore) {
    const line = `- ${mem.content}\n`;
    if (usedChars + line.length > maxChars) continue;
    selected.push(mem);
    usedChars += line.length;
  }
  return selected;
}
