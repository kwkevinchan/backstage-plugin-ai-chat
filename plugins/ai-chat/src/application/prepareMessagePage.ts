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
  BUILT_IN_PAGE_CONTEXT_ROUTES,
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  isEntityRef,
  matchPageContextRoute,
  MAX_PAGE_ACTIONS,
  MAX_PAGE_LABEL_LENGTH,
  MAX_PAGE_PARAM_KEY_LENGTH,
  MAX_PAGE_PARAM_VALUE_LENGTH,
  MAX_PAGE_PARAMS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  type ChatInputConfig,
  type ChatPageContext,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { serializeCurrentPage } from '../adapters/serializeCurrentPage';
import { isOnChatRootPath } from './useChatRootPath';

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

function mergeParams(
  whitelistedQueryParams: Record<string, string> | undefined,
  hookParams: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!whitelistedQueryParams && !hookParams) return undefined;
  const merged = {
    ...(whitelistedQueryParams ?? {}),
    ...(hookParams ?? {}),
  };
  const entries = Object.entries(merged);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.slice(0, MAX_PAGE_PARAMS));
}

export interface BuildMessagePageContextOptions {
  current: ChatPageContext;
  search: string;
  chatRootPath: string;
  inputConfig?: ChatInputConfig;
  tools: Readonly<Record<string, unknown>>;
  getHookContribution?: () => PageContextContribution | undefined;
  serialize?: typeof serializeCurrentPage;
}

/**
 * Enriches the outgoing `ChatPageContext` at send / insert / queue time.
 *
 * Precedence: plugin hook (`useAiChatPageContext`) > `aiChat.pageContext.routes`
 * > built-in route rules > DOM fallback snapshot.
 */
export function buildMessagePageContext(
  options: BuildMessagePageContextOptions,
): ChatPageContext {
  const {
    current,
    search,
    chatRootPath,
    inputConfig,
    tools,
    getHookContribution,
    serialize = serializeCurrentPage,
  } = options;

  if (inputConfig?.pageSnapshot?.enabled !== true) {
    return current;
  }
  if (isOnChatRootPath(current.path, chatRootPath)) {
    return current;
  }

  let hookContribution: PageContextContribution | undefined;
  try {
    hookContribution = getHookContribution?.();
  } catch {
    hookContribution = undefined;
  }

  const routes =
    inputConfig?.pageContext?.routes ?? BUILT_IN_PAGE_CONTEXT_ROUTES;
  const matched = matchPageContextRoute(current.path, routes, search);

  let whitelistedQueryParams: Record<string, string> | undefined;
  if (matched?.route.queryParams && matched.route.queryParams.length > 0) {
    const sp = new URLSearchParams(search);
    const picked: Record<string, string> = {};
    for (const key of matched.route.queryParams) {
      const value = sp.get(key)?.trim();
      if (value && !value.includes('\u0000')) {
        picked[key] = value.slice(0, MAX_PAGE_PARAM_VALUE_LENGTH);
      }
    }
    if (Object.keys(picked).length > 0) {
      whitelistedQueryParams = picked;
    }
  }

  const rawHookEntityRef = normalizeHookString(
    hookContribution?.entityRef,
    255,
  );
  const hookEntityRef =
    rawHookEntityRef && isEntityRef(rawHookEntityRef)
      ? rawHookEntityRef
      : undefined;
  const hookLabel = normalizeHookString(
    hookContribution?.label,
    MAX_PAGE_LABEL_LENGTH,
  );
  const hookParams = normalizeHookParams(hookContribution?.params);
  const hookActions = normalizeHookActions(hookContribution?.actions);
  const hookData = normalizeHookData(hookContribution?.data);

  const mergedParams = mergeParams(whitelistedQueryParams, hookParams);
  const candidateActions = hookActions ?? matched?.route.actions ?? [];
  const hasAvailableAction = candidateActions.some(actionId =>
    Object.prototype.hasOwnProperty.call(tools, actionId),
  );

  const captured = serialize({
    mode: hasAvailableAction || hookData !== undefined ? 'lightweight' : 'full',
    maxChars:
      inputConfig?.pageSnapshot?.maxChars ?? DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  });

  if (
    !hookEntityRef &&
    !hookLabel &&
    !hookActions &&
    hookData === undefined &&
    !mergedParams &&
    !captured.title &&
    !captured.snapshot &&
    !captured.alerts?.length &&
    !captured.dialogs?.length
  ) {
    return current;
  }

  return {
    ...current,
    ...(hookEntityRef ? { entityRef: hookEntityRef } : {}),
    ...(captured.title ? { title: captured.title } : {}),
    ...(captured.snapshot ? { snapshot: captured.snapshot } : {}),
    ...(hookLabel ? { label: hookLabel } : {}),
    ...(mergedParams ? { params: mergedParams } : {}),
    ...(hookActions ? { actions: hookActions } : {}),
    ...(captured.alerts?.length ? { alerts: captured.alerts } : {}),
    ...(captured.dialogs?.length ? { dialogs: captured.dialogs } : {}),
    ...(hookData !== undefined ? { data: hookData } : {}),
  };
}

export interface BuildApprovalPageContextOptions {
  current?: ChatPageContext;
  search: string;
  chatRootPath: string;
  inputConfig?: ChatInputConfig;
  getHookContribution?: () => PageContextContribution | undefined;
  serialize?: typeof serializeCurrentPage;
}

/**
 * Captures a fresh full DOM snapshot plus active plugin hook state right when
 * the user approves a `read_current_page` tool call.
 *
 * Returns `undefined` when `pageSnapshot.enabled` is not true or when the user
 * is on the standalone AI Chat route (`isOnChatRootPath`), so AI Chat DOM is
 * never captured.
 */
export function buildApprovalPageContext(
  options: BuildApprovalPageContextOptions,
): ChatPageContext | undefined {
  const {
    current,
    search,
    chatRootPath,
    inputConfig,
    getHookContribution,
    serialize = serializeCurrentPage,
  } = options;

  if (!current || inputConfig?.pageSnapshot?.enabled !== true) {
    return undefined;
  }
  if (isOnChatRootPath(current.path, chatRootPath)) {
    return undefined;
  }

  let hookContribution: PageContextContribution | undefined;
  try {
    hookContribution = getHookContribution?.();
  } catch {
    hookContribution = undefined;
  }

  const routes =
    inputConfig?.pageContext?.routes ?? BUILT_IN_PAGE_CONTEXT_ROUTES;
  const matched = matchPageContextRoute(current.path, routes, search);

  let whitelistedQueryParams: Record<string, string> | undefined;
  if (matched?.route.queryParams && matched.route.queryParams.length > 0) {
    const sp = new URLSearchParams(search);
    const picked: Record<string, string> = {};
    for (const key of matched.route.queryParams) {
      const value = sp.get(key)?.trim();
      if (value && !value.includes('\u0000')) {
        picked[key] = value.slice(0, MAX_PAGE_PARAM_VALUE_LENGTH);
      }
    }
    if (Object.keys(picked).length > 0) {
      whitelistedQueryParams = picked;
    }
  }

  const rawHookEntityRef = normalizeHookString(
    hookContribution?.entityRef,
    255,
  );
  const hookEntityRef =
    rawHookEntityRef && isEntityRef(rawHookEntityRef)
      ? rawHookEntityRef
      : undefined;
  const hookLabel = normalizeHookString(
    hookContribution?.label,
    MAX_PAGE_LABEL_LENGTH,
  );
  const hookParams = normalizeHookParams(hookContribution?.params);
  const hookActions = normalizeHookActions(hookContribution?.actions);
  const hookData = normalizeHookData(hookContribution?.data);

  const mergedParams = mergeParams(whitelistedQueryParams, hookParams);
  const captured = serialize({
    mode: 'full',
    maxChars:
      inputConfig?.pageSnapshot?.maxChars ?? DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  });

  return {
    ...current,
    ...(hookEntityRef ? { entityRef: hookEntityRef } : {}),
    ...(captured.title ? { title: captured.title } : {}),
    ...(captured.snapshot ? { snapshot: captured.snapshot } : {}),
    ...(hookLabel ? { label: hookLabel } : {}),
    ...(mergedParams ? { params: mergedParams } : {}),
    ...(hookActions ? { actions: hookActions } : {}),
    ...(captured.alerts?.length ? { alerts: captured.alerts } : {}),
    ...(captured.dialogs?.length ? { dialogs: captured.dialogs } : {}),
    ...(hookData !== undefined ? { data: hookData } : {}),
  };
}
