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

import {
  estimateNodeSize,
  estimateTextBox,
  GROUP_FONT_SIZE,
  LABEL_FONT_SIZE,
  MIN_NODE_HEIGHT,
  MIN_NODE_WIDTH,
  type ExcalidrawLayoutResult,
  type LayoutArrow,
  type LayoutBox,
  type LayoutGroup,
  type LayoutNode,
  type LayoutPoint,
} from '../domain/excalidrawElements';
import type { ExcalidrawDiagramSpec } from '../domain/excalidrawSpec';
import { loadElk, type ElkExtendedEdge, type ElkNode } from './diagramLoaders';

const GROUP_HEADER_HEIGHT = 44;
const GROUP_PAD = 24;

/** Lazily loads `elkjs` and runs compound layout on an ELK graph. */
async function runElkLayout(graph: ElkNode): Promise<ElkNode> {
  const { default: ELK } = await loadElk();
  const elk = new ELK();
  return elk.layout(graph);
}

/** The diagram as a compound graph of ELK, with the estimated sizes of its texts. */
function elkGraphOf(spec: ExcalidrawDiagramSpec): ElkNode {
  const elkDirection = spec.direction === 'LR' ? 'RIGHT' : 'DOWN';
  const groupElkNodes = new Map<string, ElkNode>();
  for (const group of spec.groups) {
    const titleBox = estimateTextBox(
      group.title,
      GROUP_FONT_SIZE,
      GROUP_PAD * 2,
      0,
    );
    groupElkNodes.set(group.id, {
      id: group.id,
      width: Math.max(MIN_NODE_WIDTH + GROUP_PAD * 2, titleBox.width),
      height: GROUP_HEADER_HEIGHT + GROUP_PAD * 2,
      children: [],
      layoutOptions: {
        'elk.padding': `[top=${GROUP_HEADER_HEIGHT},left=${GROUP_PAD},bottom=${GROUP_PAD},right=${GROUP_PAD}]`,
        'elk.direction': elkDirection,
        'elk.spacing.nodeNode': '40',
        'elk.layered.spacing.nodeNodeBetweenLayers': '52',
        'elk.nodeSize.constraints': 'MINIMUM_SIZE',
        'elk.nodeSize.minimum': `(${Math.max(
          MIN_NODE_WIDTH + GROUP_PAD * 2,
          titleBox.width,
        )}, ${GROUP_HEADER_HEIGHT + GROUP_PAD * 2})`,
      },
    });
  }

  const rootChildren: ElkNode[] = [];
  for (const group of spec.groups) {
    const elkGroup = groupElkNodes.get(group.id)!;
    const parent = group.parent ? groupElkNodes.get(group.parent) : undefined;
    if (parent) {
      parent.children!.push(elkGroup);
    } else {
      rootChildren.push(elkGroup);
    }
  }

  for (const node of spec.nodes) {
    const size = estimateNodeSize(node.text);
    const elkLeaf: ElkNode = {
      id: node.id,
      width: size.width,
      height: size.height,
    };
    const parent = node.group ? groupElkNodes.get(node.group) : undefined;
    if (parent) {
      parent.children!.push(elkLeaf);
    } else {
      rootChildren.push(elkLeaf);
    }
  }

  const edges: ElkExtendedEdge[] = spec.arrows.map((arrow, index) => {
    const labelBox = arrow.label
      ? estimateTextBox(arrow.label, LABEL_FONT_SIZE, 16, 8)
      : undefined;
    return {
      id: `arrow_${index}`,
      sources: [arrow.from],
      targets: [arrow.to],
      ...(labelBox && arrow.label
        ? {
            labels: [
              {
                id: `arrow_${index}_label`,
                text: arrow.label,
                width: labelBox.width,
                height: labelBox.height,
              },
            ],
          }
        : {}),
    };
  });

  return {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': elkDirection,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '48',
      'elk.layered.spacing.nodeNodeBetweenLayers': '64',
      'elk.spacing.edgeNode': '28',
      'elk.spacing.edgeEdge': '20',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]',
    },
    children: rootChildren,
    edges,
  };
}

/** The boxes and the arrows of the laid out graph, in coordinates of the diagram. */
function layoutResultOf(
  spec: ExcalidrawDiagramSpec,
  laidOut: ElkNode,
): ExcalidrawLayoutResult {
  const groupMap = new Map(spec.groups.map(group => [group.id, group]));
  const nodeMap = new Map(spec.nodes.map(node => [node.id, node]));
  const titleOffsetY = spec.title ? 48 : 0;
  const groups: LayoutGroup[] = [];
  const nodes: LayoutNode[] = [];
  const boxById = new Map<string, LayoutBox>();
  const edgeContainerOffset = new Map<string, LayoutPoint>();

  function collect(
    container: ElkNode,
    offsetX: number,
    offsetY: number,
    depth: number,
  ) {
    for (const edge of container.edges ?? []) {
      edgeContainerOffset.set(edge.id, { x: offsetX, y: offsetY });
    }
    for (const child of container.children ?? []) {
      const absX = offsetX + (child.x ?? 0);
      const absY = offsetY + (child.y ?? 0);
      const width = child.width ?? MIN_NODE_WIDTH;
      const height = child.height ?? MIN_NODE_HEIGHT;
      const box: LayoutBox = { id: child.id, x: absX, y: absY, width, height };
      boxById.set(child.id, box);

      const groupSpec = groupMap.get(child.id);
      if (groupSpec) {
        groups.push({
          ...box,
          title: groupSpec.title,
          parent: groupSpec.parent,
          color: groupSpec.color,
          depth,
        });
        collect(child, absX, absY, depth + 1);
      } else {
        const nodeSpec = nodeMap.get(child.id);
        if (nodeSpec) {
          nodes.push({
            ...box,
            text: nodeSpec.text,
            group: nodeSpec.group,
            color: nodeSpec.color,
          });
        }
      }
    }
  }

  collect(laidOut, 0, titleOffsetY, 0);

  // Gather all routed edges anywhere in the ELK hierarchy (ELK may move edges to lowest common ancestor).
  const routedEdges = new Map<string, ElkExtendedEdge>();
  function collectEdges(container: ElkNode) {
    for (const edge of container.edges ?? []) {
      routedEdges.set(edge.id, edge);
    }
    for (const child of container.children ?? []) {
      collectEdges(child);
    }
  }
  collectEdges(laidOut);

  const arrows: LayoutArrow[] = spec.arrows.map((arrow, index) => {
    const id = `arrow_${index}`;
    const routed = routedEdges.get(id);
    const offset = edgeContainerOffset.get(id) ?? { x: 0, y: titleOffsetY };
    const section = routed?.sections?.[0];
    let points: LayoutPoint[];
    if (section) {
      points = [
        {
          x: section.startPoint.x + offset.x,
          y: section.startPoint.y + offset.y,
        },
        ...(section.bendPoints ?? []).map(p => ({
          x: p.x + offset.x,
          y: p.y + offset.y,
        })),
        { x: section.endPoint.x + offset.x, y: section.endPoint.y + offset.y },
      ];
    } else {
      const fromBox = boxById.get(arrow.from);
      const toBox = boxById.get(arrow.to);
      points = [
        {
          x: fromBox ? fromBox.x + fromBox.width / 2 : 0,
          y: fromBox ? fromBox.y + fromBox.height / 2 : titleOffsetY,
        },
        {
          x: toBox ? toBox.x + toBox.width / 2 : 100,
          y: toBox ? toBox.y + toBox.height / 2 : titleOffsetY,
        },
      ];
    }
    return {
      id,
      from: arrow.from,
      to: arrow.to,
      label: arrow.label,
      points,
    };
  });

  // Sort groups outer-to-inner so Excalidraw paints parent containers behind children.
  groups.sort((a, b) => a.depth - b.depth);

  return {
    title: spec.title,
    groups,
    nodes,
    arrows,
    width: Math.ceil(laidOut.width ?? 400),
    height: Math.ceil((laidOut.height ?? 300) + titleOffsetY),
  };
}

/**
 * Computes a non-overlapping nested layout with orthogonal arrow routes. ELK
 * loads on first use; a test can give its own `runLayout`.
 */
export async function layoutExcalidrawDiagram(
  spec: ExcalidrawDiagramSpec,
  runLayout: (graph: ElkNode) => Promise<ElkNode> = runElkLayout,
): Promise<ExcalidrawLayoutResult> {
  return layoutResultOf(spec, await runLayout(elkGraphOf(spec)));
}
