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

import type { PageContextContribution } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  isEntityRef,
  MAX_PAGE_ACTIONS,
  MAX_PAGE_LABEL_LENGTH,
  MAX_PAGE_PARAM_KEY_LENGTH,
  MAX_PAGE_PARAM_VALUE_LENGTH,
  MAX_PAGE_PARAMS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  type ChatPageContext,
  type ChatPageContextRoute,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

// What a page says about itself (`useAiChatPageContext`, from any plugin) and
// what its route allows, cut to the limits of the backend.

type PageDataValue = Exclude<ChatPageContext['data'], undefined>;

const MAX_ACTION_ID_LENGTH = 200;
const MAX_DATA_DEPTH = 6;
const MAX_DATA_ARRAY_ITEMS = 50;
const MAX_DATA_OBJECT_KEYS = 50;

function stripNul(value: string): string {
  return value.split('\u0000').join('');
}

function normalizeHookString(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = stripNul(value).trim();
  return cleaned.length > 0 ? cleaned.slice(0, maxLength) : undefined;
}

function normalizeHookParams(
  params: unknown,
): Record<string, string> | undefined {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return undefined;
  }
  const entries: Array<[string, string]> = [];
  for (const [rawKey, rawValue] of Object.entries(params)) {
    if (entries.length >= MAX_PAGE_PARAMS) break;
    const key = normalizeHookString(rawKey, MAX_PAGE_PARAM_KEY_LENGTH);
    const value = normalizeHookString(rawValue, MAX_PAGE_PARAM_VALUE_LENGTH);
    if (!key || !value) continue;
    entries.push([key, value]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function normalizeHookActions(actions: unknown): string[] | undefined {
  if (!Array.isArray(actions) || actions.length === 0) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of actions) {
    if (out.length >= MAX_PAGE_ACTIONS) break;
    const id = normalizeHookString(raw, MAX_ACTION_ID_LENGTH);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > 0 ? out : undefined;
}

function cleanJsonValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): PageDataValue | undefined {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    return stripNul(value);
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  if (seen.has(value)) {
    return '[circular]';
  }
  if (depth >= MAX_DATA_DEPTH) {
    return '[truncated]';
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const out: PageDataValue[] = [];
      const limit = Math.min(value.length, MAX_DATA_ARRAY_ITEMS);
      for (let i = 0; i < limit; i += 1) {
        const cleaned = cleanJsonValue(value[i], depth + 1, seen);
        if (cleaned !== undefined) {
          out.push(cleaned);
        }
      }
      return out;
    }
    const entries: Array<[string, PageDataValue]> = [];
    for (const [rawKey, rawVal] of Object.entries(value)) {
      if (entries.length >= MAX_DATA_OBJECT_KEYS) break;
      const key = stripNul(rawKey);
      if (!key) continue;
      const cleaned = cleanJsonValue(rawVal, depth + 1, seen);
      if (cleaned !== undefined) {
        entries.push([key, cleaned]);
      }
    }
    return Object.fromEntries(entries);
  } finally {
    seen.delete(value);
  }
}

function normalizeHookData(data: unknown): PageDataValue | undefined {
  if (data === undefined) return undefined;
  const cleaned = cleanJsonValue(data, 0, new WeakSet());
  if (cleaned === undefined) return undefined;
  if (typeof cleaned === 'string') {
    const trimmed = cleaned.trim();
    return trimmed.length > 0
      ? trimmed.slice(0, MAX_PAGE_SNAPSHOT_LENGTH)
      : undefined;
  }
  const serialized = JSON.stringify(cleaned);
  if (serialized.length <= MAX_PAGE_SNAPSHOT_LENGTH * 2) {
    return cleaned;
  }
  return serialized.slice(0, MAX_PAGE_SNAPSHOT_LENGTH);
}

/** The valid part of what the page of a plugin gave. */
export function cleanPageContribution(
  contribution: PageContextContribution | undefined,
) {
  const entityRef = normalizeHookString(contribution?.entityRef, 255);
  return {
    entityRef: entityRef && isEntityRef(entityRef) ? entityRef : undefined,
    label: normalizeHookString(contribution?.label, MAX_PAGE_LABEL_LENGTH),
    params: normalizeHookParams(contribution?.params),
    actions: normalizeHookActions(contribution?.actions),
    data: normalizeHookData(contribution?.data),
  };
}

/** The query parameters of the page that its route allows. */
export function allowedQueryParams(
  route: ChatPageContextRoute | undefined,
  search: string,
): Record<string, string> | undefined {
  if (!route?.queryParams || route.queryParams.length === 0) return undefined;
  const searchParams = new URLSearchParams(search);
  const picked: Record<string, string> = {};
  for (const key of route.queryParams) {
    const value = searchParams.get(key)?.trim();
    if (value && !value.includes('\u0000')) {
      picked[key] = value.slice(0, MAX_PAGE_PARAM_VALUE_LENGTH);
    }
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

/** Both kinds of parameters; those of the plugin win. */
export function mergePageParams(
  queryParams: Record<string, string> | undefined,
  hookParams: Record<string, string> | undefined,
): Record<string, string> | undefined {
  const entries = Object.entries({ ...queryParams, ...hookParams });
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.slice(0, MAX_PAGE_PARAMS));
}
