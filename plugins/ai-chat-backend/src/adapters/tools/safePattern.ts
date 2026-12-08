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

import type { JsonValue } from '@kwkevinchan/ai-chat-harness';

/** The longest `pattern` of an input schema from an outside server. */
export const MAX_SCHEMA_PATTERN_CHARS = 256;

/** How deep a schema is searched for patterns. A deeper one is refused. */
const MAX_SCHEMA_DEPTH = 50;

/**
 * Whether the regular expression is simple enough to run on input without
 * the risk of catastrophic backtracking. This is a check on the text, not a
 * proof: it refuses a long pattern, a back reference, a lookaround, and a
 * group that is repeated and that holds a repeat or an alternative itself
 * (`(a+)+`, `(a|aa)*`, `(\d+\.)+`). Those are the shapes that blow up.
 */
export function isSafePattern(pattern: string): boolean {
  if (pattern.length > MAX_SCHEMA_PATTERN_CHARS) return false;
  if (/\\[1-9]|\\k</.test(pattern)) return false;
  if (/\(\?<?[=!]/.test(pattern)) return false;
  // Each open group: whether it holds a repeat or an alternative.
  const stack: boolean[] = [];
  let inClass = false;
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (inClass) {
      if (char === ']') inClass = false;
      continue;
    }
    if (char === '[') {
      inClass = true;
    } else if (char === '(') {
      stack.push(false);
    } else if (char === '|') {
      if (stack.length > 0) stack[stack.length - 1] = true;
    } else if (isRepeat(pattern, index)) {
      if (stack.length > 0) stack[stack.length - 1] = true;
    } else if (char === ')') {
      const holdsRepeat = stack.pop() ?? false;
      if (holdsRepeat && isRepeat(pattern, index + 1)) return false;
      // A group with a repeat inside makes its parent hold a repeat too.
      if (holdsRepeat && stack.length > 0) stack[stack.length - 1] = true;
    }
  }
  return true;
}

/** `*`, `+` or `{n,}` / `{n,m}` at `index`. `?` and `{n}` do not repeat without bound. */
function isRepeat(pattern: string, index: number): boolean {
  const char = pattern[index];
  if (char === '*' || char === '+') return true;
  if (char !== '{') return false;
  const match = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index, index + 24));
  if (!match) return false;
  if (match[2] === undefined) return false;
  return match[3] === '' || Number(match[3]) > 1;
}

/**
 * A copy of the schema without the `pattern` and `patternProperties` entries
 * that are not safe, so compiling it cannot hang the process. The server
 * still checks its own input; the chat just does not repeat that check for a
 * pattern it cannot run safely. `undefined` when the schema is nested deeper
 * than 50 levels.
 */
export function withoutUnsafePatterns(
  schema: JsonValue,
): JsonValue | undefined {
  return clean(schema, 0);
}

function clean(
  value: JsonValue | undefined,
  depth: number,
): JsonValue | undefined {
  if (depth > MAX_SCHEMA_DEPTH) return undefined;
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const item of value) {
      const next = clean(item, depth + 1);
      if (next === undefined) return undefined;
      items.push(next);
    }
    return items;
  }
  if (typeof value !== 'object' || value === null) return value;
  const out: { [key: string]: JsonValue } = {};
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    if (key === 'pattern' && typeof child === 'string') {
      if (isSafePattern(child)) out[key] = child;
      continue;
    }
    let source: JsonValue = child;
    if (
      key === 'patternProperties' &&
      typeof child === 'object' &&
      child !== null &&
      !Array.isArray(child)
    ) {
      source = Object.fromEntries(
        Object.entries(child).filter(([pattern]) => isSafePattern(pattern)),
      ) as JsonValue;
    }
    const next = clean(source, depth + 1);
    if (next === undefined) return undefined;
    out[key] = next;
  }
  return out;
}
