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

/** Matches a tool id or entity ref against an exact value or trailing `prefix:*` wildcard pattern. */
export function matchesToolPattern(toolId: string, pattern: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) {
    return toolId.startsWith(pattern.slice(0, -1));
  }
  return toolId === pattern;
}

/** Returns true if `toolId` matches any pattern in `patterns`. */
export function matchesAnyToolPattern(
  toolId: string,
  patterns: readonly string[],
): boolean {
  return patterns.some(pattern => matchesToolPattern(toolId, pattern));
}

/** Case-insensitive entity ref pattern matcher for `denyEntities`. */
export function matchesEntityDenyList(
  entityRef: string,
  denyEntities: readonly string[],
): boolean {
  const normalized = entityRef.trim().toLowerCase();
  if (!normalized) return false;
  return denyEntities.some(pattern =>
    matchesToolPattern(normalized, pattern.trim().toLowerCase()),
  );
}
