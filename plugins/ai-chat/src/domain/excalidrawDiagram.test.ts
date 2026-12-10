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
  estimateNodeSize,
  excalidrawFilename,
  layoutExcalidrawDiagram,
  parseExcalidrawSpec,
  type ElkNode,
} from './excalidrawDiagram';

describe('excalidrawDiagram domain', () => {
  it('sizes CJK text wider than equivalent-length ASCII so labels are not truncated', () => {
    const ascii = estimateNodeSize('ServiceA');
    const cjk = estimateNodeSize('金流核心服務系統');
    expect(cjk.width).toBeGreaterThan(ascii.width);
    expect(cjk.height).toBeGreaterThanOrEqual(56);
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

  it('produces clean .excalidraw.svg filenames', () => {
    expect(excalidrawFilename('Payments Architecture')).toBe(
      'payments-architecture.excalidraw.svg',
    );
    expect(excalidrawFilename('金流部署圖 v2')).toBe(
      '金流部署圖-v2.excalidraw.svg',
    );
    expect(excalidrawFilename(undefined)).toBe('diagram.excalidraw.svg');
  });
});
