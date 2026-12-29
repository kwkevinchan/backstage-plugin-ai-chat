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
  matchPageContextRoute,
  type ChatInputConfig,
  type ChatPageContext,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  allowedQueryParams,
  cleanPageContribution,
  mergePageParams,
} from '../domain/pageContribution';
import type { SerializedPageSnapshot } from '../domain/types';
import { isOnChatRootPath } from './useChatRootPath';

export interface BuildApprovalPageContextOptions {
  current?: ChatPageContext;
  search: string;
  chatRootPath: string;
  inputConfig?: ChatInputConfig;
  getHookContribution?: () => PageContextContribution | undefined;
  /** Reads the page that the user is on (`serializeCurrentPage`). */
  serialize(options: {
    mode: 'full' | 'lightweight';
    maxChars: number;
  }): SerializedPageSnapshot;
}

export interface BuildMessagePageContextOptions
  extends BuildApprovalPageContextOptions {
  current: ChatPageContext;
}

/** The page is read only when the backend asks for it, and never on the chat page. */
function canCapture(
  options: BuildApprovalPageContextOptions,
  current: ChatPageContext,
): boolean {
  return (
    options.inputConfig?.pageSnapshot?.enabled === true &&
    !isOnChatRootPath(current.path, options.chatRootPath)
  );
}

/** What the plugin of the page and the route say about it. */
function describePage(
  options: BuildApprovalPageContextOptions,
  current: ChatPageContext,
) {
  let contribution: PageContextContribution | undefined;
  try {
    contribution = options.getHookContribution?.();
  } catch {
    contribution = undefined;
  }
  const routes =
    options.inputConfig?.pageContext?.routes ?? BUILT_IN_PAGE_CONTEXT_ROUTES;
  const route = matchPageContextRoute(
    current.path,
    routes,
    options.search,
  )?.route;
  const hook = cleanPageContribution(contribution);
  return {
    hook,
    params: mergePageParams(
      allowedQueryParams(route, options.search),
      hook.params,
    ),
  };
}

/** The fields to add to the page: what was described, and what was read. */
function capturePage(
  options: BuildApprovalPageContextOptions,
  { hook, params }: ReturnType<typeof describePage>,
): Partial<ChatPageContext> {
  const captured = options.serialize({
    mode: 'full',
    maxChars:
      options.inputConfig?.pageSnapshot?.maxChars ??
      DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  });
  return {
    ...(hook.entityRef ? { entityRef: hook.entityRef } : {}),
    ...(captured.title ? { title: captured.title } : {}),
    ...(captured.snapshot ? { snapshot: captured.snapshot } : {}),
    ...(hook.label ? { label: hook.label } : {}),
    ...(params ? { params } : {}),
    ...(hook.actions ? { actions: hook.actions } : {}),
    ...(captured.alerts?.length ? { alerts: captured.alerts } : {}),
    ...(captured.dialogs?.length ? { dialogs: captured.dialogs } : {}),
    ...(hook.data !== undefined ? { data: hook.data } : {}),
  };
}

/**
 * Enriches the outgoing `ChatPageContext` at send / insert / queue time. The
 * full page is read on every route: the model gets the page card only, and the
 * snapshot is kept with the message for `read_current_page`.
 *
 * Precedence: plugin hook (`useAiChatPageContext`) > `aiChat.pageContext.routes`
 * > built-in route rules.
 */
export function buildMessagePageContext(
  options: BuildMessagePageContextOptions,
): ChatPageContext {
  const { current } = options;
  if (!canCapture(options, current)) return current;
  const added = capturePage(options, describePage(options, current));
  return Object.keys(added).length > 0 ? { ...current, ...added } : current;
}

/**
 * Captures a fresh full DOM snapshot plus active plugin hook state right when
 * the user approves a `read_current_page` tool call (policy `ask`).
 *
 * Returns `undefined` when `pageSnapshot.enabled` is not true or when the user
 * is on the standalone AI Chat route (`isOnChatRootPath`), so AI Chat DOM is
 * never captured.
 */
export function buildApprovalPageContext(
  options: BuildApprovalPageContextOptions,
): ChatPageContext | undefined {
  const { current } = options;
  if (!current || !canCapture(options, current)) return undefined;
  const page = describePage(options, current);
  // The call reads the page itself, so it offers no other actions for it.
  // When a full snapshot was captured, it already includes alerts and dialogs;
  // omit the duplicate arrays so approval and tool_result payloads stay compact.
  const { actions: _actions, ...added } = capturePage(options, page);
  if (added.snapshot) {
    delete added.alerts;
    delete added.dialogs;
  }
  return { ...current, ...added };
}
