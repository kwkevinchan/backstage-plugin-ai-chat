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

// The part of the graph of ELK that the layout uses.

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
  langCode?: string;
  initialData?: Record<string, unknown>;
  onChange?: (elements: readonly Record<string, unknown>[]) => void;
}

export interface ExcalidrawModule {
  exportToSvg(options: ExcalidrawExportOptions): Promise<SVGSVGElement>;
  Excalidraw: ComponentType<ExcalidrawComponentProps>;
}

export function loadElk(): Promise<{ default: ElkConstructor }>;

export function loadExcalidraw(): Promise<ExcalidrawModule>;

export function loadExcalidrawEditor(): Promise<ExcalidrawModule>;
