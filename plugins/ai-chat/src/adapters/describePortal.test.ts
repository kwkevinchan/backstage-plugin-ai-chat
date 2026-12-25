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
  coreExtensionData,
  type AppTree,
} from '@backstage/frontend-plugin-api';
import { EntityContentBlueprint } from '@backstage/plugin-catalog-react/alpha';
import {
  describePortalFromAppTree,
  describePortalFromSidebarDom,
} from './describePortal';

type Data = { path?: string; title?: string; tabTitle?: string };

function nodeOf(
  id: string,
  pluginId: string,
  data: Data,
  parent?: unknown,
  options: { disabled?: boolean } = {},
): any {
  const values = new Map<string, string | undefined>([
    [coreExtensionData.routePath.id, data.path],
    [coreExtensionData.title.id, data.title],
    [EntityContentBlueprint.dataRefs.title.id, data.tabTitle],
  ]);
  return {
    spec: { id, plugin: { pluginId }, disabled: options.disabled === true },
    edges: { attachedTo: parent ? { node: parent } : undefined },
    instance: options.disabled
      ? undefined
      : { getData: (ref: { id: string }) => values.get(ref.id) },
  };
}

describe('describePortalFromAppTree', () => {
  it('lists plugins, top pages and entity tabs, without the framework', () => {
    const root = nodeOf('app', 'app', {});
    const routes = nodeOf('app/routes', 'app', {}, root);
    const catalog = nodeOf(
      'page:catalog/entity',
      'catalog',
      { path: '/catalog/:namespace/:kind/:name', title: 'Entity' },
      routes,
    );
    const nodes = [
      root,
      routes,
      catalog,
      nodeOf(
        'entity-content:temporal/runs',
        'temporal',
        { path: '/workflows', tabTitle: 'Workflows' },
        catalog,
      ),
      nodeOf('page:api-docs', 'api-docs', { path: '/api-docs' }, routes),
      nodeOf('page:search', 'search', { path: '/search' }, routes, {
        disabled: true,
      }),
    ];
    const tree = {
      nodes: new Map(nodes.map(node => [node.spec.id, node])),
    } as unknown as AppTree;

    expect(describePortalFromAppTree(tree, { title: 'Portal' })).toEqual({
      title: 'Portal',
      plugins: [{ id: 'api-docs' }, { id: 'catalog' }, { id: 'temporal' }],
      pages: [
        { title: 'api-docs', path: '/api-docs', plugin: 'api-docs' },
        {
          title: 'Entity',
          path: '/catalog/:namespace/:kind/:name',
          plugin: 'catalog',
        },
      ],
      entityTabs: [
        {
          title: 'Workflows',
          path: '/catalog/:namespace/:kind/:name/workflows',
          plugin: 'temporal',
        },
      ],
    });
  });
});

describe('describePortalFromSidebarDom', () => {
  it('reads only the links of the sidebar that stay inside the portal', () => {
    document.body.innerHTML = `
      <nav>
        <a href="/docs?x=1#y">Docs</a>
        <a href="/catalog" aria-label="Catalog"></a>
        <a href="https://other.example/">Other</a>
        <a href="//other.example/">Other</a>
        <a href="#">Top</a>
        <a href="javascript:void(0)">Run</a>
        <a href="/api/proxy">Api</a>
        <div data-ai-chat-ignore><a href="/ignored">Ignored</a></div>
      </nav>
      <div data-ai-chat-root><nav><a href="/ai-chat">Chat</a></nav></div>
      <a href="/not-in-sidebar">Elsewhere</a>`;

    expect(describePortalFromSidebarDom(document)).toEqual({
      pages: [
        { title: 'Catalog', path: '/catalog' },
        { title: 'Docs', path: '/docs' },
      ],
    });
  });
});
