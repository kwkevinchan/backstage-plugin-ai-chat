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

/**
 * A small JSON pointer reader and writer. Pointers come from configuration,
 * which already refused anything that is not a path of names. There is no
 * evaluation.
 */

export function readPointer(value: unknown, pointer: string): unknown {
  let current = value;
  for (const segment of segmentsOf(pointer)) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || String(index) !== segment)
        return undefined;
      current = current[index];
      continue;
    }
    if (typeof current === 'object' && current !== null) {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

export type PointerWrite =
  | { ok: true; value: unknown }
  | { ok: false; message: string };

/**
 * Iterative (stack-safe) check that returns `true` when `value` contains
 * nested objects or arrays deeper than `maxDepth`.
 */
export function exceedsJsonDepth(value: unknown, maxDepth: number): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const stack: Array<{ node: unknown; depth: number }> = [
    { node: value, depth: 0 },
  ];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > maxDepth) return true;
    const { node, depth } = current;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const child = node[i];
        if (typeof child === 'object' && child !== null) {
          stack.push({ node: child, depth: depth + 1 });
        }
      }
    } else if (typeof node === 'object' && node !== null) {
      for (const child of Object.values(node as Record<string, unknown>)) {
        if (typeof child === 'object' && child !== null) {
          stack.push({ node: child, depth: depth + 1 });
        }
      }
    }
  }
  return false;
}

/**
 * A deep copy of `root` with `value` at `pointer`. A missing object along the
 * path is created. An existing value of the wrong shape is an error, and so
 * is an append (`-`) onto something that is not an array.
 */
export function writePointer(
  root: unknown,
  pointer: string,
  value: unknown,
): PointerWrite {
  const segments = segmentsOf(pointer);
  if (segments.length === 0) {
    return { ok: false, message: 'The pointer does not name a field.' };
  }
  let clone: Record<string, unknown> | unknown[];
  try {
    clone = cloneContainer(root);
  } catch (error) {
    if (error instanceof RangeError) {
      return {
        ok: false,
        message: 'The action input exceeds the maximum nesting depth.',
      };
    }
    throw error;
  }
  let parent: unknown = clone;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    const next = childOf(parent, segment);
    if (next.created) {
      if (!setChild(parent, segment, next.value)) {
        return {
          ok: false,
          message: `The field ${pointer} does not fit the action input.`,
        };
      }
    } else if (!isContainer(next.value)) {
      return {
        ok: false,
        message: `The field ${pointer} does not fit the action input.`,
      };
    }
    parent = next.created ? next.value : existingChild(parent, segment);
  }
  const last = segments[segments.length - 1];
  if (last === '-' && Array.isArray(parent)) {
    parent.push(value);
    return { ok: true, value: clone };
  }
  if (!setChild(parent, last, value)) {
    return {
      ok: false,
      message: `The field ${pointer} does not fit the action input.`,
    };
  }
  return { ok: true, value: clone };
}

/** Removes `pointer` from a deep copy. A missing path leaves the value as it is. */
export function deletePointer(root: unknown, pointer: string): unknown {
  const segments = segmentsOf(pointer);
  if (segments.length === 0 || !isContainer(root)) return root;
  const clone = cloneContainer(root);
  let parent: unknown = clone;
  for (let i = 0; i < segments.length - 1; i++) {
    parent = existingChild(parent, segments[i]);
    if (!isContainer(parent)) return clone;
  }
  const last = segments[segments.length - 1];
  if (Array.isArray(parent)) {
    const index = Number(last);
    if (Number.isInteger(index) && String(index) === last) {
      parent.splice(index, 1);
    }
  } else if (typeof parent === 'object' && parent !== null) {
    delete (parent as Record<string, unknown>)[last];
  }
  return clone;
}

function segmentsOf(pointer: string): string[] {
  if (pointer === '' || pointer === '/') return [];
  return pointer
    .split('/')
    .slice(1)
    .map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function isContainer(
  value: unknown,
): value is Record<string, unknown> | unknown[] {
  return typeof value === 'object' && value !== null;
}

function cloneContainer(root: unknown): Record<string, unknown> | unknown[] {
  if (Array.isArray(root)) return structuredClone(root);
  if (typeof root === 'object' && root !== null) {
    return structuredClone(root) as Record<string, unknown>;
  }
  return {};
}

function childOf(
  parent: unknown,
  segment: string,
): { created: boolean; value: unknown } {
  const current = existingChild(parent, segment);
  if (isContainer(current)) return { created: false, value: current };
  if (current !== undefined) return { created: false, value: current };
  return { created: true, value: {} };
}

function existingChild(parent: unknown, segment: string): unknown {
  if (Array.isArray(parent)) {
    const index = Number(segment);
    if (!Number.isInteger(index) || String(index) !== segment) return undefined;
    return parent[index];
  }
  if (typeof parent === 'object' && parent !== null) {
    return (parent as Record<string, unknown>)[segment];
  }
  return undefined;
}

function setChild(parent: unknown, segment: string, value: unknown): boolean {
  if (Array.isArray(parent)) {
    const index = Number(segment);
    if (!Number.isInteger(index) || index < 0 || String(index) !== segment) {
      return false;
    }
    if (index > parent.length) return false;
    parent[index] = value;
    return true;
  }
  if (typeof parent === 'object' && parent !== null) {
    (parent as Record<string, unknown>)[segment] = value;
    return true;
  }
  return false;
}
