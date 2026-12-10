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

import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { InputError } from '@backstage/errors';

/** Default action name registered under the AI chat backend plugin. */
export const EXCALIDRAW_ACTION_NAME = 'diagram:render-excalidraw';

export interface ExcalidrawGroupSpec {
  id: string;
  title: string;
  parent?: string;
  color?: string;
}

export interface ExcalidrawNodeSpec {
  id: string;
  text: string;
  group?: string;
  color?: string;
}

export interface ExcalidrawArrowSpec {
  from: string;
  to: string;
  label?: string;
}

export interface ExcalidrawDiagramSpec {
  title?: string;
  direction: 'TB' | 'LR';
  groups: ExcalidrawGroupSpec[];
  nodes: ExcalidrawNodeSpec[];
  arrows: ExcalidrawArrowSpec[];
}

function assertUniqueId(seen: Set<string>, id: string, label: string): void {
  if (seen.has(id)) {
    throw new InputError(`Duplicate ${label} id "${id}"`);
  }
  seen.add(id);
}

/**
 * Validates semantic integrity (unique ids, valid group parent references,
 * acyclic group hierarchy, valid node groups, and valid arrow endpoints) and
 * returns a normalized diagram specification without manual coordinates.
 */
export function normalizeExcalidrawSpec(input: {
  title?: string;
  direction?: 'TB' | 'LR';
  groups?: ExcalidrawGroupSpec[];
  nodes: ExcalidrawNodeSpec[];
  arrows?: ExcalidrawArrowSpec[];
}): ExcalidrawDiagramSpec {
  const groups: ExcalidrawGroupSpec[] = (input.groups ?? []).map(g => ({
    id: g.id.trim(),
    title: g.title.trim(),
    ...(g.parent?.trim() ? { parent: g.parent.trim() } : {}),
    ...(g.color?.trim() ? { color: g.color.trim() } : {}),
  }));

  const nodes: ExcalidrawNodeSpec[] = input.nodes.map(n => ({
    id: n.id.trim(),
    text: n.text.trim(),
    ...(n.group?.trim() ? { group: n.group.trim() } : {}),
    ...(n.color?.trim() ? { color: n.color.trim() } : {}),
  }));

  const arrows: ExcalidrawArrowSpec[] = (input.arrows ?? []).map(a => ({
    from: a.from.trim(),
    to: a.to.trim(),
    ...(a.label?.trim() ? { label: a.label.trim() } : {}),
  }));

  const allIds = new Set<string>();
  const groupById = new Map<string, ExcalidrawGroupSpec>();
  for (const group of groups) {
    if (!group.id || !group.title) {
      throw new InputError('Every group must have a non-empty id and title');
    }
    assertUniqueId(allIds, group.id, 'diagram element');
    groupById.set(group.id, group);
  }

  for (const group of groups) {
    if (group.parent !== undefined && !groupById.has(group.parent)) {
      throw new InputError(
        `Group "${group.id}" references unknown parent group "${group.parent}"`,
      );
    }
  }

  // Detect cycles in parent references.
  for (const group of groups) {
    const visited = new Set<string>([group.id]);
    let current = group.parent;
    while (current !== undefined) {
      if (visited.has(current)) {
        throw new InputError(
          `Group "${group.id}" has a circular parent reference involving "${current}"`,
        );
      }
      visited.add(current);
      current = groupById.get(current)?.parent;
    }
  }

  for (const node of nodes) {
    if (!node.id || !node.text) {
      throw new InputError('Every node must have a non-empty id and text');
    }
    assertUniqueId(allIds, node.id, 'diagram element');
    if (node.group !== undefined && !groupById.has(node.group)) {
      throw new InputError(
        `Node "${node.id}" references unknown group "${node.group}"`,
      );
    }
  }

  for (const arrow of arrows) {
    if (!allIds.has(arrow.from)) {
      throw new InputError(
        `Arrow references unknown source id "${arrow.from}"`,
      );
    }
    if (!allIds.has(arrow.to)) {
      throw new InputError(`Arrow references unknown target id "${arrow.to}"`);
    }
  }

  const trimmedTitle = input.title?.trim();
  return {
    ...(trimmedTitle ? { title: trimmedTitle } : {}),
    direction: input.direction ?? 'TB',
    groups,
    nodes,
    arrows,
  };
}

/**
 * Registers the read-only `diagram:render-excalidraw` Backstage Action that
 * validates a semantic architecture diagram specification (without coordinates)
 * and returns the normalized spec for frontend ELK + Excalidraw rendering.
 *
 * Administrators expose this action to agents by adding `'ai-chat'` to
 * `backend.actions.pluginSources` (exposing the action id
 * `ai-chat:diagram:render-excalidraw`, which is accepted by the frontend
 * renderer alongside `diagram:render-excalidraw`).
 */
export function registerExcalidrawAction(
  actionsRegistry: ActionsRegistryService,
  name = EXCALIDRAW_ACTION_NAME,
): void {
  actionsRegistry.register({
    name,
    title: 'Render Excalidraw diagram',
    description:
      'Renders a hand-drawn Excalidraw architecture or deployment diagram directly in chat with automatic non-overlapping layout. Provide semantic groups (supports nested parent groups), nodes, and arrows; do NOT supply manual x/y coordinates.',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          title: z
            .string()
            .min(1)
            .max(200)
            .optional()
            .describe('Optional diagram title shown at the top.'),
          direction: z
            .enum(['TB', 'LR'])
            .optional()
            .describe(
              'Layout direction: TB (top-to-bottom, default) or LR (left-to-right).',
            ),
          groups: z
            .array(
              z.object({
                id: z.string().min(1).describe('Unique group identifier.'),
                title: z.string().min(1).describe('Group header label.'),
                parent: z
                  .string()
                  .min(1)
                  .optional()
                  .describe(
                    'Optional parent group id for nested containers (e.g. Cluster -> Namespace).',
                  ),
                color: z
                  .string()
                  .min(1)
                  .optional()
                  .describe(
                    'Optional semantic color (blue, green, orange, red, purple, yellow, teal, gray) or #hex.',
                  ),
              }),
            )
            .optional()
            .describe('Optional nested container groups.'),
          nodes: z
            .array(
              z.object({
                id: z.string().min(1).describe('Unique node identifier.'),
                text: z
                  .string()
                  .min(1)
                  .describe(
                    'Node display text (supports multiple lines separated by \\n and CJK characters).',
                  ),
                group: z
                  .string()
                  .min(1)
                  .optional()
                  .describe('Optional enclosing group id.'),
                color: z
                  .string()
                  .min(1)
                  .optional()
                  .describe(
                    'Optional semantic color (blue, green, orange, red, purple, yellow, teal, gray) or #hex.',
                  ),
              }),
            )
            .min(1)
            .describe('Nodes to render in the diagram.'),
          arrows: z
            .array(
              z.object({
                from: z
                  .string()
                  .min(1)
                  .describe('Source node or group identifier.'),
                to: z
                  .string()
                  .min(1)
                  .describe('Target node or group identifier.'),
                label: z
                  .string()
                  .min(1)
                  .optional()
                  .describe('Optional edge label.'),
              }),
            )
            .optional()
            .describe('Directed arrows between nodes or groups.'),
        }),
      output: z =>
        z.object({
          title: z.string().optional(),
          direction: z.enum(['TB', 'LR']),
          groups: z.array(
            z.object({
              id: z.string(),
              title: z.string(),
              parent: z.string().optional(),
              color: z.string().optional(),
            }),
          ),
          nodes: z.array(
            z.object({
              id: z.string(),
              text: z.string(),
              group: z.string().optional(),
              color: z.string().optional(),
            }),
          ),
          arrows: z.array(
            z.object({
              from: z.string(),
              to: z.string(),
              label: z.string().optional(),
            }),
          ),
        }),
    },
    action: async ({ input }) => ({
      output: normalizeExcalidrawSpec(input),
    }),
  });
}
