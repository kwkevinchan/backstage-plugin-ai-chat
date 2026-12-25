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
  MAX_PORTAL_BYTES,
  MAX_PORTAL_ENTITY_TABS,
  MAX_PORTAL_NAME_LENGTH,
  MAX_PORTAL_PAGES,
  MAX_PORTAL_PATH_LENGTH,
  MAX_PORTAL_PLUGINS,
  type PortalPage,
  type PortalPlugin,
  type PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The pages every app of Backstage with this plugin has, for no client list. */
const DEFAULT_PAGES: readonly PortalPage[] = [
  { title: 'Catalog', path: '/catalog', plugin: 'catalog' },
  { title: 'Docs', path: '/docs', plugin: 'techdocs' },
  { title: 'AI chat', path: '/ai-chat', plugin: 'ai-chat' },
];

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
// eslint-disable-next-line no-control-regex
const NOT_IN_PATH = /[\s\u0000-\u001f\u007f-\u009f\\]/;

/** An id or a title without control characters, cut to its limit. */
function nameOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value
    .replace(CONTROL_CHARS, '')
    .slice(0, MAX_PORTAL_NAME_LENGTH)
    .trim();
  return name.length > 0 ? name : undefined;
}

function isPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_PORTAL_PATH_LENGTH &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !NOT_IN_PATH.test(value)
  );
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The entries of `value` that `read` accepts, at most `max` of them. */
function entriesOf<T>(
  value: unknown,
  max: number,
  read: (entry: Record<string, unknown>) => T | undefined,
): T[] {
  const result: T[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    if (result.length === max) break;
    const record = recordOf(entry);
    const item = record && read(record);
    if (item !== undefined) result.push(item);
  }
  return result;
}

function pluginOf(entry: Record<string, unknown>): PortalPlugin | undefined {
  const id = nameOf(entry.id);
  if (id === undefined) return undefined;
  const title = nameOf(entry.title);
  return { id, ...(title !== undefined && { title }) };
}

function pageOf(entry: Record<string, unknown>): PortalPage | undefined {
  const { path } = entry;
  if (!isPath(path)) return undefined;
  const plugin = nameOf(entry.plugin);
  return {
    title: nameOf(entry.title) ?? path.slice(0, MAX_PORTAL_NAME_LENGTH),
    path,
    ...(plugin !== undefined && { plugin }),
  };
}

/**
 * The list of the client, which is not trusted: what is not valid is left
 * out, and the message goes on. `undefined` when nothing is left.
 */
export function sanitizePortalSummary(
  value: unknown,
): PortalSummary | undefined {
  const record = recordOf(value);
  if (!record) return undefined;
  const plugins = entriesOf(record.plugins, MAX_PORTAL_PLUGINS, pluginOf);
  const pages = entriesOf(record.pages, MAX_PORTAL_PAGES, pageOf);
  const entityTabs = entriesOf(
    record.entityTabs,
    MAX_PORTAL_ENTITY_TABS,
    pageOf,
  );
  if (plugins.length + pages.length + entityTabs.length === 0) return undefined;
  const title = nameOf(record.title);
  return {
    ...(title !== undefined && { title }),
    plugins,
    pages,
    entityTabs,
  };
}

const bytesOf = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * `summary` under `MAX_PORTAL_BYTES`: pages are kept first, then entity tabs,
 * then plugins.
 */
function withinSize(summary: PortalSummary): PortalSummary {
  if (bytesOf(summary) <= MAX_PORTAL_BYTES) return summary;
  const result: PortalSummary = {
    ...(summary.title !== undefined && { title: summary.title }),
    plugins: [],
    pages: [],
    entityTabs: [],
    truncated: true,
  };
  let size = bytesOf(result);
  const fill = <T>(from: readonly T[], to: T[]) => {
    for (const entry of from) {
      // One byte for the comma.
      const next = size + bytesOf(entry) + 1;
      if (next > MAX_PORTAL_BYTES) return;
      to.push(entry);
      size = next;
    }
  };
  fill(summary.pages, result.pages);
  fill(summary.entityTabs ?? [], result.entityTabs!);
  fill(summary.plugins ?? [], result.plugins!);
  return result;
}

/**
 * What `describe_portal` answers: the sanitized list of the client, or the
 * default pages without one. The title of the configuration of the app wins
 * over the one of the client.
 */
export function portalSummaryOf(
  client: unknown,
  appTitle?: string,
): PortalSummary {
  const sent = sanitizePortalSummary(client);
  const title = nameOf(appTitle) ?? sent?.title;
  return withinSize({
    ...(title !== undefined && { title }),
    plugins: sent?.plugins ?? [],
    pages: sent?.pages.length ? sent.pages : [...DEFAULT_PAGES],
    entityTabs: sent?.entityTabs ?? [],
  });
}
