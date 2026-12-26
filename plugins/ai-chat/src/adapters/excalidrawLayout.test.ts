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
  buildExcalidrawElements,
  type LayoutBox,
} from '../domain/excalidrawElements';
import { parseExcalidrawSpec } from '../domain/excalidrawSpec';
import type { ElkNode } from './diagramLoaders';
import { layoutExcalidrawDiagram } from './excalidrawLayout';

function boxesOverlap(a: LayoutBox, b: LayoutBox): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function containsBox(outer: LayoutBox, inner: LayoutBox): boolean {
  return (
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.width <= outer.x + outer.width + 1 &&
    inner.y + inner.height <= outer.y + outer.height + 1
  );
}

describe('excalidrawLayout adapter', () => {
  it('computes non-overlapping nested compound layout with real elkjs and preserves parent containment', async () => {
    const spec = parseExcalidrawSpec({
      title: '生產環境部署圖',
      direction: 'LR',
      groups: [
        { id: 'cluster', title: 'Production Cluster', color: 'blue' },
        {
          id: 'ns-payments',
          title: 'Namespace: payments',
          parent: 'cluster',
          color: 'green',
        },
        {
          id: 'ns-data',
          title: 'Namespace: data',
          parent: 'cluster',
          color: 'orange',
        },
      ],
      nodes: [
        { id: 'ingress', text: 'API Gateway' },
        { id: 'pay-api', text: '金流服務 API', group: 'ns-payments' },
        { id: 'pay-worker', text: '對帳 Worker', group: 'ns-payments' },
        { id: 'pg', text: 'PostgreSQL 16', group: 'ns-data' },
      ],
      arrows: [
        { from: 'ingress', to: 'pay-api', label: 'HTTPS' },
        { from: 'pay-api', to: 'pay-worker', label: 'Temporal' },
        { from: 'pay-api', to: 'pg', label: 'SQL' },
      ],
    });
    expect(spec).toBeDefined();

    const layout = await layoutExcalidrawDiagram(spec!);

    // Outer cluster contains both inner namespaces.
    const cluster = layout.groups.find(g => g.id === 'cluster')!;
    const nsPay = layout.groups.find(g => g.id === 'ns-payments')!;
    const nsData = layout.groups.find(g => g.id === 'ns-data')!;
    expect(containsBox(cluster, nsPay)).toBe(true);
    expect(containsBox(cluster, nsData)).toBe(true);
    expect(boxesOverlap(nsPay, nsData)).toBe(false);

    // Every leaf node is non-overlapping with every other leaf node.
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        expect(boxesOverlap(layout.nodes[i], layout.nodes[j])).toBe(false);
      }
    }

    // Nodes inside groups are contained inside their respective group boxes.
    const payApi = layout.nodes.find(n => n.id === 'pay-api')!;
    const payWorker = layout.nodes.find(n => n.id === 'pay-worker')!;
    const pg = layout.nodes.find(n => n.id === 'pg')!;
    expect(containsBox(nsPay, payApi)).toBe(true);
    expect(containsBox(nsPay, payWorker)).toBe(true);
    expect(containsBox(nsData, pg)).toBe(true);

    // Excalidraw elements wire boundElements text and two-way bound arrows.
    const elements = buildExcalidrawElements(layout);
    const payRect = elements.find(e => e.id === 'pay-api')!;
    const payText = elements.find(e => e.id === 'pay-api_text')!;
    expect(payText.containerId).toBe('pay-api');
    expect(payRect.boundElements).toEqual(
      expect.arrayContaining([
        { id: 'pay-api_text', type: 'text' },
        { id: 'arrow_0', type: 'arrow' },
      ]),
    );

    const arrow0 = elements.find(e => e.id === 'arrow_0')!;
    expect(arrow0.startBinding).toMatchObject({ elementId: 'ingress' });
    expect(arrow0.endBinding).toMatchObject({ elementId: 'pay-api' });
    const arrow0Label = elements.find(e => e.id === 'arrow_0_label')!;
    expect(arrow0Label.containerId).toBe('arrow_0');
    expect(arrow0Label.text).toBe('HTTPS');
  });

  it('builds a compound ELK graph, converts coordinates to absolute boxes, and wires bound elements', async () => {
    const spec = parseExcalidrawSpec({
      title: '生產環境部署圖',
      direction: 'LR',
      groups: [{ id: 'cluster', title: 'Production Cluster', color: 'blue' }],
      nodes: [
        { id: 'ingress', text: 'API Gateway' },
        { id: 'pay-api', text: '金流服務 API', group: 'cluster' },
      ],
      arrows: [{ from: 'ingress', to: 'pay-api', label: 'HTTPS' }],
    });
    expect(spec).toBeDefined();

    const stubRunner = async (graph: ElkNode): Promise<ElkNode> => ({
      ...graph,
      width: 520,
      height: 200,
      children: [
        { id: 'ingress', x: 24, y: 60, width: 160, height: 60 },
        {
          id: 'cluster',
          x: 240,
          y: 24,
          width: 240,
          height: 150,
          children: [{ id: 'pay-api', x: 24, y: 48, width: 180, height: 64 }],
        },
      ],
      edges: [
        {
          id: 'arrow_0',
          sources: ['ingress'],
          targets: ['pay-api'],
          sections: [
            {
              startPoint: { x: 184, y: 90 },
              endPoint: { x: 264, y: 104 },
            },
          ],
        },
      ],
    });

    const layout = await layoutExcalidrawDiagram(spec!, stubRunner);
    expect(layout.groups).toHaveLength(1);
    expect(layout.groups[0]).toMatchObject({
      id: 'cluster',
      x: 240,
      y: 72, // 24 + 48 titleOffsetY
      depth: 0,
    });
    const payApi = layout.nodes.find(n => n.id === 'pay-api')!;
    expect(payApi).toMatchObject({
      id: 'pay-api',
      x: 264, // 240 + 24
      y: 120, // 72 + 48
    });

    const elements = buildExcalidrawElements(layout);
    const payRect = elements.find(e => e.id === 'pay-api')!;
    const payText = elements.find(e => e.id === 'pay-api_text')!;
    expect(payText.containerId).toBe('pay-api');
    expect(payRect.boundElements).toEqual(
      expect.arrayContaining([
        { id: 'pay-api_text', type: 'text' },
        { id: 'arrow_0', type: 'arrow' },
      ]),
    );

    const arrow0 = elements.find(e => e.id === 'arrow_0')!;
    expect(arrow0.startBinding).toMatchObject({ elementId: 'ingress' });
    expect(arrow0.endBinding).toMatchObject({ elementId: 'pay-api' });
    const arrow0Label = elements.find(e => e.id === 'arrow_0_label')!;
    expect(arrow0Label.containerId).toBe('arrow_0');
    expect(arrow0Label.text).toBe('HTTPS');
  });
});
