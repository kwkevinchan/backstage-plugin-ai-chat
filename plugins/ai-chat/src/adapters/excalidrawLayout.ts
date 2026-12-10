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
  layoutExcalidrawDiagram,
  type ElkNode,
  type ExcalidrawDiagramSpec,
  type ExcalidrawLayoutResult,
} from '../domain/excalidrawDiagram';
import { loadElk } from './diagramLoaders';

/** Lazily loads `elkjs` and runs compound layout on an ELK graph. */
export async function runElkLayout(graph: ElkNode): Promise<ElkNode> {
  const { default: ELK } = await loadElk();
  const elk = new ELK();
  return elk.layout(graph);
}

/**
 * Computes a non-overlapping compound layout for an Excalidraw diagram spec
 * using the lazily loaded `elkjs` adapter.
 */
export function layoutExcalidrawDiagramWithElk(
  spec: ExcalidrawDiagramSpec,
): Promise<ExcalidrawLayoutResult> {
  return layoutExcalidrawDiagram(spec, runElkLayout);
}
