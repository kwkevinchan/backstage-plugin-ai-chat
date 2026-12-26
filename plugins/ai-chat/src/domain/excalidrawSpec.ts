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

/** Action ids handled by the built-in Excalidraw diagram renderer. */
export const EXCALIDRAW_ACTION_IDS = [
  'diagram:render-excalidraw',
  'ai-chat:diagram:render-excalidraw',
] as const;

export interface ExcalidrawGroupSpec {
  readonly id: string;
  readonly title: string;
  readonly parent?: string;
  readonly color?: string;
}

export interface ExcalidrawNodeSpec {
  readonly id: string;
  readonly text: string;
  readonly group?: string;
  readonly color?: string;
}

export interface ExcalidrawArrowSpec {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
}

export interface ExcalidrawDiagramSpec {
  readonly title?: string;
  readonly direction: 'TB' | 'LR';
  readonly groups: readonly ExcalidrawGroupSpec[];
  readonly nodes: readonly ExcalidrawNodeSpec[];
  readonly arrows: readonly ExcalidrawArrowSpec[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

/** Safely parses a tool output object into an `ExcalidrawDiagramSpec`. */
export function parseExcalidrawSpec(
  value: unknown,
): ExcalidrawDiagramSpec | undefined {
  if (!isRecord(value) || !Array.isArray(value.nodes)) return undefined;
  const groups: ExcalidrawGroupSpec[] = [];
  if (Array.isArray(value.groups)) {
    for (const item of value.groups) {
      if (!isRecord(item)) continue;
      const id = optionalString(item.id);
      const title = optionalString(item.title);
      if (!id || !title) continue;
      groups.push({
        id,
        title,
        ...(optionalString(item.parent)
          ? { parent: optionalString(item.parent) }
          : {}),
        ...(optionalString(item.color)
          ? { color: optionalString(item.color) }
          : {}),
      });
    }
  }
  const nodes: ExcalidrawNodeSpec[] = [];
  for (const item of value.nodes) {
    if (!isRecord(item)) continue;
    const id = optionalString(item.id);
    const text = optionalString(item.text);
    if (!id || !text) continue;
    nodes.push({
      id,
      text,
      ...(optionalString(item.group)
        ? { group: optionalString(item.group) }
        : {}),
      ...(optionalString(item.color)
        ? { color: optionalString(item.color) }
        : {}),
    });
  }
  if (nodes.length === 0) return undefined;

  const validIds = new Set<string>([
    ...groups.map(g => g.id),
    ...nodes.map(n => n.id),
  ]);
  const arrows: ExcalidrawArrowSpec[] = [];
  if (Array.isArray(value.arrows)) {
    for (const item of value.arrows) {
      if (!isRecord(item)) continue;
      const from = optionalString(item.from);
      const to = optionalString(item.to);
      if (!from || !to || !validIds.has(from) || !validIds.has(to)) continue;
      arrows.push({
        from,
        to,
        ...(optionalString(item.label)
          ? { label: optionalString(item.label) }
          : {}),
      });
    }
  }

  return {
    ...(optionalString(value.title)
      ? { title: optionalString(value.title) }
      : {}),
    direction: value.direction === 'LR' ? 'LR' : 'TB',
    groups,
    nodes,
    arrows,
  };
}

/** Builds a clean download filename ending with `.excalidraw.svg`. */
export function excalidrawFilename(title?: string): string {
  const slug = (title ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'diagram'}.excalidraw.svg`;
}
