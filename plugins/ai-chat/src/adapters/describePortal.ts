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
import type {
  PortalPage,
  PortalPlugin,
  PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

type AppNode = AppTree['root'];

/** The plugins of the framework: they are not features of the portal. */
const FRAMEWORK_PLUGINS = new Set(['app', 'root']);

/** The page of an entity: the routes under it are its tabs. */
const ENTITY_PAGE_ID = 'page:catalog/entity';

export interface DescribePortalOptions {
  /** `app.title` of the configuration. */
  title?: string;
}

const routePathOf = (node: AppNode) =>
  node.instance?.getData(coreExtensionData.routePath);

const byPath = (a: PortalPage, b: PortalPage) => a.path.localeCompare(b.path);

/** The routes of the node and of its parents, as one path. */
function fullPathOf(node: AppNode): string {
  const parts: string[] = [];
  for (let at: AppNode | undefined = node; at; ) {
    parts.unshift(...(routePathOf(at)?.split('/').filter(Boolean) ?? []));
    at = at.edges.attachedTo?.node;
  }
  return `/${parts.join('/')}`;
}

function parentsOf(node: AppNode): AppNode[] {
  const parents: AppNode[] = [];
  for (let at = node.edges.attachedTo?.node; at; ) {
    parents.push(at);
    at = at.edges.attachedTo?.node;
  }
  return parents;
}

/** The plugins, pages and entity tabs of an app of the new frontend system. */
export function describePortalFromAppTree(
  tree: AppTree,
  options: DescribePortalOptions = {},
): PortalSummary {
  const plugins = new Map<string, PortalPlugin>();
  const pages: PortalPage[] = [];
  const entityTabs: PortalPage[] = [];
  for (const node of tree.nodes.values()) {
    if (!node.instance || node.spec.disabled) continue;
    const { pluginId, title: pluginTitle } = node.spec.plugin;
    if (FRAMEWORK_PLUGINS.has(pluginId)) continue;
    plugins.set(pluginId, {
      id: pluginId,
      ...(pluginTitle && { title: pluginTitle }),
    });
    if (routePathOf(node) === undefined) continue;
    const parents = parentsOf(node);
    const isTab = parents.some(parent => parent.spec.id === ENTITY_PAGE_ID);
    const isPage =
      node.spec.id.startsWith('page:') &&
      parents.every(parent => routePathOf(parent) === undefined);
    if (!isTab && !isPage) continue;
    const title =
      (isTab
        ? node.instance.getData(EntityContentBlueprint.dataRefs.title)
        : undefined) ??
      node.instance.getData(coreExtensionData.title) ??
      pluginTitle ??
      pluginId;
    (isTab ? entityTabs : pages).push({
      title,
      path: fullPathOf(node),
      plugin: pluginId,
    });
  }
  return {
    ...(options.title && { title: options.title }),
    plugins: [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id)),
    pages: pages.sort(byPath),
    entityTabs: entityTabs.sort(byPath),
  };
}

const SIDEBAR_LINKS = 'nav a[href], [data-testid="sidebar-root"] a[href]';

const NOT_READ = '[data-ai-chat-root], [data-ai-chat-ignore]';

/**
 * For an app with no app tree (the legacy frontend system): the links of the
 * sidebar that stay inside the portal.
 */
export function describePortalFromSidebarDom(
  doc: Document,
  options: DescribePortalOptions = {},
): PortalSummary {
  const pages = new Map<string, PortalPage>();
  for (const link of doc.querySelectorAll(SIDEBAR_LINKS)) {
    if (link.closest(NOT_READ)) continue;
    const href = link.getAttribute('href') ?? '';
    // A path of this origin only: this leaves out other sites, `#` and
    // `javascript:`.
    if (!href.startsWith('/') || href.startsWith('//')) continue;
    const path = href.split(/[?#]/)[0];
    if (path === '/api' || path.startsWith('/api/') || pages.has(path)) {
      continue;
    }
    const title =
      link.textContent?.trim() || link.getAttribute('aria-label')?.trim();
    pages.set(path, { title: title || path, path });
  }
  return {
    ...(options.title && { title: options.title }),
    pages: [...pages.values()].sort(byPath),
  };
}
