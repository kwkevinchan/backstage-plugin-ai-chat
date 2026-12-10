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

import type { ComponentType } from 'react';

export interface ElkPoint {
  x: number;
  y: number;
}

export interface ElkEdgeSection {
  startPoint: ElkPoint;
  endPoint: ElkPoint;
  bendPoints?: ElkPoint[];
}

export interface ElkExtendedEdge {
  id: string;
  sources: string[];
  targets: string[];
  labels?: Array<{
    id?: string;
    text?: string;
    width?: number;
    height?: number;
  }>;
  sections?: ElkEdgeSection[];
}

export interface ElkNode {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  children?: ElkNode[];
  edges?: ElkExtendedEdge[];
  layoutOptions?: Record<string, string>;
}

export interface ElkConstructor {
  new (): {
    layout(graph: ElkNode): Promise<ElkNode>;
  };
}

export interface ExcalidrawExportOptions {
  elements: readonly Record<string, unknown>[];
  appState: Record<string, unknown>;
  files: null;
}

export interface ExcalidrawComponentProps {
  theme?: 'light' | 'dark';
  initialData?: Record<string, unknown>;
  onChange?: (elements: readonly Record<string, unknown>[]) => void;
}

export function loadElk(): Promise<{ default: ElkConstructor }>;

export function loadExcalidraw(): Promise<{
  exportToSvg(options: ExcalidrawExportOptions): Promise<SVGSVGElement>;
  Excalidraw: ComponentType<ExcalidrawComponentProps>;
}>;
