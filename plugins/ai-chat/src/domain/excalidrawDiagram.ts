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

export interface ElkPoint {
  readonly x: number;
  readonly y: number;
}

export interface ElkEdgeSection {
  readonly startPoint: ElkPoint;
  readonly endPoint: ElkPoint;
  readonly bendPoints?: readonly ElkPoint[];
}

export interface ElkExtendedEdge {
  readonly id: string;
  readonly sources: string[];
  readonly targets: string[];
  readonly labels?: Array<{
    readonly id?: string;
    readonly text?: string;
    readonly width?: number;
    readonly height?: number;
  }>;
  readonly sections?: readonly ElkEdgeSection[];
}

export interface ElkNode {
  readonly id: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  children?: ElkNode[];
  readonly edges?: ElkExtendedEdge[];
  readonly layoutOptions?: Record<string, string>;
}

/** Function that lays out an ELK compound graph and returns the positioned tree. */
export type ElkLayoutRunner = (graph: ElkNode) => Promise<ElkNode>;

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

export interface LayoutBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LayoutGroup extends LayoutBox {
  readonly title: string;
  readonly parent?: string;
  readonly color?: string;
  readonly depth: number;
}

export interface LayoutNode extends LayoutBox {
  readonly text: string;
  readonly group?: string;
  readonly color?: string;
}

export interface LayoutPoint {
  readonly x: number;
  readonly y: number;
}

export interface LayoutArrow {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly points: readonly LayoutPoint[];
}

export interface ExcalidrawLayoutResult {
  readonly title?: string;
  readonly groups: readonly LayoutGroup[];
  readonly nodes: readonly LayoutNode[];
  readonly arrows: readonly LayoutArrow[];
  readonly width: number;
  readonly height: number;
}

const NODE_FONT_SIZE = 16;
const GROUP_FONT_SIZE = 15;
const TITLE_FONT_SIZE = 22;
const LABEL_FONT_SIZE = 14;
const LINE_HEIGHT_RATIO = 1.35;
const MIN_NODE_WIDTH = 140;
const MIN_NODE_HEIGHT = 56;
const NODE_PAD_X = 44;
const NODE_PAD_Y = 28;
const GROUP_HEADER_HEIGHT = 44;
const GROUP_PAD = 24;

// Full-width CJK, Hiragana, Katakana, Hangul, CJK punctuation, and emoji ranges.
const WIDE_CHAR =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

/** Estimates rendered pixel width of a single line, accounting for CJK wide glyphs. */
export function estimateLineWidth(line: string, fontSize: number): number {
  let width = 0;
  for (const ch of line) {
    if (WIDE_CHAR.test(ch) || ch.codePointAt(0)! > 0xffff) {
      width += fontSize * 1.12;
    } else if (ch === ' ' || ch === 'i' || ch === 'l' || ch === 'I') {
      width += fontSize * 0.42;
    } else {
      width += fontSize * 0.64;
    }
  }
  return Math.ceil(width);
}

/** Estimates width & height of multi-line text with generous padding so CJK never truncates. */
export function estimateTextBox(
  text: string,
  fontSize: number,
  padX = 0,
  padY = 0,
): { width: number; height: number } {
  const lines = text.split(/\r?\n/);
  const maxLine = lines.reduce(
    (best, line) => Math.max(best, estimateLineWidth(line, fontSize)),
    0,
  );
  const lineHeight = Math.ceil(fontSize * LINE_HEIGHT_RATIO);
  return {
    width: Math.ceil(maxLine + padX),
    height: Math.ceil(Math.max(1, lines.length) * lineHeight + padY),
  };
}

export function estimateNodeSize(text: string): {
  width: number;
  height: number;
} {
  const box = estimateTextBox(text, NODE_FONT_SIZE, NODE_PAD_X, NODE_PAD_Y);
  return {
    width: Math.max(MIN_NODE_WIDTH, box.width),
    height: Math.max(MIN_NODE_HEIGHT, box.height),
  };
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

/**
 * Computes non-overlapping nested compound layout and orthogonal arrow routes
 * using an injected ELK layout runner.
 */
export async function layoutExcalidrawDiagram(
  spec: ExcalidrawDiagramSpec,
  runLayout: ElkLayoutRunner,
): Promise<ExcalidrawLayoutResult> {
  const groupMap = new Map<string, ExcalidrawGroupSpec>();
  for (const group of spec.groups) {
    groupMap.set(group.id, group);
  }
  const nodeMap = new Map<string, ExcalidrawNodeSpec>();
  for (const node of spec.nodes) {
    nodeMap.set(node.id, node);
  }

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

  const graph: ElkNode = {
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

  const laidOut = await runLayout(graph);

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

interface PaletteEntry {
  readonly stroke: string;
  readonly fill: string;
  readonly groupFill: string;
}

const PALETTE: Record<string, PaletteEntry> = {
  blue: { stroke: '#1971c2', fill: '#d0ebff', groupFill: '#e7f5ff' },
  green: { stroke: '#2f9e44', fill: '#d3f9d8', groupFill: '#ebfbee' },
  orange: { stroke: '#e8590c', fill: '#ffe8cc', groupFill: '#fff4e6' },
  red: { stroke: '#e03131', fill: '#ffe3e3', groupFill: '#fff5f5' },
  purple: { stroke: '#7048e8', fill: '#e5dbff', groupFill: '#f3f0ff' },
  yellow: { stroke: '#f08c00', fill: '#fff3bf', groupFill: '#fff9db' },
  teal: { stroke: '#0c8599', fill: '#c5f6fa', groupFill: '#e3fafc' },
  gray: { stroke: '#495057', fill: '#f1f3f5', groupFill: '#f8f9fa' },
};

const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

function resolveColors(
  color: string | undefined,
  isGroup: boolean,
): {
  stroke: string;
  fill: string;
} {
  const key = color?.trim().toLowerCase();
  if (key && PALETTE[key]) {
    const entry = PALETTE[key];
    return {
      stroke: entry.stroke,
      fill: isGroup ? entry.groupFill : entry.fill,
    };
  }
  if (color && HEX_COLOR.test(color.trim())) {
    return {
      stroke: color.trim(),
      fill: isGroup ? 'transparent' : color.trim(),
    };
  }
  return isGroup
    ? { stroke: '#495057', fill: '#f8f9fa' }
    : { stroke: '#1e1e1e', fill: '#ffffff' };
}

function deterministicSeed(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 2147483647 || 1;
}

/** Excalidraw element shape compatible with `exportToSvg` and `<Excalidraw />`. */
export type ExcalidrawElementRecord = Record<string, unknown>;

function baseElement(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
): ExcalidrawElementRecord {
  const seed = deterministicSeed(id);
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed,
    version: 1,
    versionNonce: seed,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
  };
}

/**
 * Converts a computed ELK layout into valid Excalidraw elements featuring
 * nested containers, `boundElements` text inside every node, and two-way bound
 * arrows (with optional bound arrow labels).
 */
export function buildExcalidrawElements(
  layout: ExcalidrawLayoutResult,
): ExcalidrawElementRecord[] {
  const elements: ExcalidrawElementRecord[] = [];
  const elementById = new Map<string, ExcalidrawElementRecord>();
  const boundArrowsByTarget = new Map<
    string,
    Array<{ id: string; type: 'arrow' }>
  >();

  for (const arrow of layout.arrows) {
    const fromList = boundArrowsByTarget.get(arrow.from) ?? [];
    fromList.push({ id: arrow.id, type: 'arrow' });
    boundArrowsByTarget.set(arrow.from, fromList);

    const toList = boundArrowsByTarget.get(arrow.to) ?? [];
    toList.push({ id: arrow.id, type: 'arrow' });
    boundArrowsByTarget.set(arrow.to, toList);
  }

  if (layout.title) {
    const titleBox = estimateTextBox(layout.title, TITLE_FONT_SIZE);
    const titleEl = {
      ...baseElement(
        'diagram_title',
        'text',
        Math.max(24, Math.round((layout.width - titleBox.width) / 2)),
        8,
        titleBox.width,
        titleBox.height,
      ),
      text: layout.title,
      originalText: layout.title,
      fontSize: TITLE_FONT_SIZE,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'top',
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    };
    elements.push(titleEl);
  }

  for (const group of layout.groups) {
    const colors = resolveColors(group.color, true);
    const arrowBindings = boundArrowsByTarget.get(group.id) ?? [];
    const rect: ExcalidrawElementRecord = {
      ...baseElement(
        group.id,
        'rectangle',
        group.x,
        group.y,
        group.width,
        group.height,
      ),
      strokeColor: colors.stroke,
      backgroundColor: colors.fill,
      strokeStyle: 'dashed',
      opacity: 85,
      roundness: { type: 3 },
      boundElements: arrowBindings.length > 0 ? arrowBindings : null,
    };
    elements.push(rect);
    elementById.set(group.id, rect);

    const titleBox = estimateTextBox(group.title, GROUP_FONT_SIZE);
    const headerText: ExcalidrawElementRecord = {
      ...baseElement(
        `${group.id}_title`,
        'text',
        group.x + 12,
        group.y + 10,
        titleBox.width,
        titleBox.height,
      ),
      strokeColor: colors.stroke,
      text: group.title,
      originalText: group.title,
      fontSize: GROUP_FONT_SIZE,
      fontFamily: 1,
      textAlign: 'left',
      verticalAlign: 'top',
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    };
    elements.push(headerText);
  }

  for (const node of layout.nodes) {
    const colors = resolveColors(node.color, false);
    const textId = `${node.id}_text`;
    const arrowBindings = boundArrowsByTarget.get(node.id) ?? [];
    const boundElements = [{ id: textId, type: 'text' }, ...arrowBindings];

    const rect: ExcalidrawElementRecord = {
      ...baseElement(
        node.id,
        'rectangle',
        node.x,
        node.y,
        node.width,
        node.height,
      ),
      strokeColor: colors.stroke,
      backgroundColor: colors.fill,
      roundness: { type: 3 },
      boundElements,
    };
    elements.push(rect);
    elementById.set(node.id, rect);

    const textBox = estimateTextBox(node.text, NODE_FONT_SIZE);
    const boundText: ExcalidrawElementRecord = {
      ...baseElement(
        textId,
        'text',
        node.x + Math.max(8, Math.round((node.width - textBox.width) / 2)),
        node.y + Math.max(6, Math.round((node.height - textBox.height) / 2)),
        Math.min(node.width - 12, textBox.width),
        textBox.height,
      ),
      strokeColor: '#1e1e1e',
      text: node.text,
      originalText: node.text,
      fontSize: NODE_FONT_SIZE,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: node.id,
      autoResize: true,
      lineHeight: 1.25,
    };
    elements.push(boundText);
  }

  for (const arrow of layout.arrows) {
    const origin = arrow.points[0] ?? { x: 0, y: 0 };
    const relativePoints = arrow.points.map(
      p =>
        [Math.round(p.x - origin.x), Math.round(p.y - origin.y)] as [
          number,
          number,
        ],
    );
    const xs = relativePoints.map(p => p[0]);
    const ys = relativePoints.map(p => p[1]);
    const width = Math.max(1, Math.max(...xs) - Math.min(...xs));
    const height = Math.max(1, Math.max(...ys) - Math.min(...ys));
    const labelId = arrow.label ? `${arrow.id}_label` : undefined;

    const arrowEl: ExcalidrawElementRecord = {
      ...baseElement(arrow.id, 'arrow', origin.x, origin.y, width, height),
      points: relativePoints,
      lastCommittedPoint: null,
      startBinding: elementById.has(arrow.from)
        ? { elementId: arrow.from, focus: 0, gap: 4 }
        : null,
      endBinding: elementById.has(arrow.to)
        ? { elementId: arrow.to, focus: 0, gap: 4 }
        : null,
      startArrowhead: null,
      endArrowhead: 'arrow',
      elbowed: false,
      roundness: { type: 2 },
      boundElements: labelId ? [{ id: labelId, type: 'text' }] : null,
    };
    elements.push(arrowEl);

    if (arrow.label && labelId) {
      const midIdx = Math.floor(arrow.points.length / 2);
      const midA = arrow.points[Math.max(0, midIdx - 1)] ?? origin;
      const midB = arrow.points[midIdx] ?? origin;
      const midX = (midA.x + midB.x) / 2;
      const midY = (midA.y + midB.y) / 2;
      const labelBox = estimateTextBox(arrow.label, LABEL_FONT_SIZE);
      const labelEl: ExcalidrawElementRecord = {
        ...baseElement(
          labelId,
          'text',
          Math.round(midX - labelBox.width / 2),
          Math.round(midY - labelBox.height / 2),
          labelBox.width,
          labelBox.height,
        ),
        strokeColor: '#1e1e1e',
        text: arrow.label,
        originalText: arrow.label,
        fontSize: LABEL_FONT_SIZE,
        fontFamily: 1,
        textAlign: 'center',
        verticalAlign: 'middle',
        containerId: arrow.id,
        autoResize: true,
        lineHeight: 1.25,
      };
      elements.push(labelEl);
    }
  }

  return elements;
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
