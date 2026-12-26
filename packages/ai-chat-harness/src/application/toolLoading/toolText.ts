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

/** The longest text of one tool in a list of tools. */
export const MAX_SUMMARY_CHARS = 120;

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

/** `value` on one line. */
export function normalizeInline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** `value` on one line of at most `maxChars` characters. */
export function truncateInline(value: string, maxChars: number): string {
  const normalized = normalizeInline(value);
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** The hint of the administrator on one line, or nothing when it is blank. */
export function cleanHint(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = normalizeInline(value);
  return trimmed.length > 0 ? trimmed : undefined;
}
