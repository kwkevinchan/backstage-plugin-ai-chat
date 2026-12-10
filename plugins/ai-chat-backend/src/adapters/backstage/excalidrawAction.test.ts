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
import {
  EXCALIDRAW_ACTION_NAME,
  normalizeExcalidrawSpec,
  registerExcalidrawAction,
} from './excalidrawAction';

describe('excalidrawAction', () => {
  it('registers diagram:render-excalidraw as a read-only idempotent action and returns normalized output', async () => {
    const registered: Array<Record<string, unknown>> = [];
    const registry = {
      register: jest.fn(action => {
        registered.push(action);
      }),
    } as unknown as ActionsRegistryService;

    registerExcalidrawAction(registry);

    expect(registered).toHaveLength(1);
    const def = registered[0] as {
      name: string;
      attributes: {
        readOnly: boolean;
        idempotent: boolean;
        destructive: boolean;
      };
      action: (ctx: { input: unknown }) => Promise<{ output: unknown }>;
    };
    expect(def.name).toBe(EXCALIDRAW_ACTION_NAME);
    expect(def.attributes).toEqual({
      readOnly: true,
      idempotent: true,
      destructive: false,
    });

    const result = await def.action({
      input: {
        title: ' 生產部署架構 ',
        direction: 'LR',
        groups: [
          { id: 'cluster', title: 'K8s Cluster', color: 'blue' },
          { id: 'ns-pay', title: 'payments namespace', parent: 'cluster' },
        ],
        nodes: [
          { id: 'gw', text: 'API Gateway', color: 'green' },
          { id: 'svc', text: '金流服務\n(payments)', group: 'ns-pay' },
        ],
        arrows: [{ from: 'gw', to: 'svc', label: 'gRPC' }],
      },
    });

    expect(result.output).toEqual({
      title: '生產部署架構',
      direction: 'LR',
      groups: [
        { id: 'cluster', title: 'K8s Cluster', color: 'blue' },
        { id: 'ns-pay', title: 'payments namespace', parent: 'cluster' },
      ],
      nodes: [
        { id: 'gw', text: 'API Gateway', color: 'green' },
        { id: 'svc', text: '金流服務\n(payments)', group: 'ns-pay' },
      ],
      arrows: [{ from: 'gw', to: 'svc', label: 'gRPC' }],
    });
  });

  it('defaults direction to TB and omits optional empty fields', () => {
    expect(
      normalizeExcalidrawSpec({
        nodes: [{ id: 'a', text: 'Service A' }],
      }),
    ).toEqual({
      direction: 'TB',
      groups: [],
      nodes: [{ id: 'a', text: 'Service A' }],
      arrows: [],
    });
  });

  it('rejects duplicate ids, unknown parents/groups, parent cycles, and unknown arrow endpoints', () => {
    expect(() =>
      normalizeExcalidrawSpec({
        nodes: [
          { id: 'a', text: 'One' },
          { id: 'a', text: 'Two' },
        ],
      }),
    ).toThrow(/Duplicate diagram element id "a"/);

    expect(() =>
      normalizeExcalidrawSpec({
        groups: [{ id: 'g1', title: 'G1', parent: 'missing' }],
        nodes: [{ id: 'a', text: 'A' }],
      }),
    ).toThrow(/unknown parent group "missing"/);

    expect(() =>
      normalizeExcalidrawSpec({
        groups: [
          { id: 'g1', title: 'G1', parent: 'g2' },
          { id: 'g2', title: 'G2', parent: 'g1' },
        ],
        nodes: [{ id: 'a', text: 'A', group: 'g1' }],
      }),
    ).toThrow(/circular parent reference/);

    expect(() =>
      normalizeExcalidrawSpec({
        nodes: [{ id: 'a', text: 'A', group: 'missing' }],
      }),
    ).toThrow(/unknown group "missing"/);

    expect(() =>
      normalizeExcalidrawSpec({
        nodes: [{ id: 'a', text: 'A' }],
        arrows: [{ from: 'a', to: 'ghost' }],
      }),
    ).toThrow(/unknown target id "ghost"/);
  });
});
