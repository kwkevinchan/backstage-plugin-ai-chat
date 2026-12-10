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

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import {
  isEntityRef,
  isPagePath,
  type ChatPageContext,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { isOnChatRootPath, useChatRootPath } from './useChatRootPath';

/** The query parameter of the chat page that names the entity it opens for. */
export const ENTITY_REF_PARAM = 'entityRef';

/**
 * Valid entity reference from the `?entityRef=...` query parameter of the
 * current route, or `undefined` when absent or invalid.
 */
export function useRouteEntityRef(): string | undefined {
  const { search } = useLocation();
  return useMemo(() => {
    const raw = new URLSearchParams(search).get(ENTITY_REF_PARAM)?.trim();
    return raw && isEntityRef(raw) ? raw : undefined;
  }, [search]);
}

/**
 * The page the user is on (B-01): the path, and the entity when the route
 * carries `?entityRef=component:default/example`. Returns `undefined` while
 * the user is on the AI Chat plugin's own routes (`/ai-chat` or
 * `/ai-chat/<sessionId>`) so messages do not attach a redundant self-page
 * reference.
 */
export function usePageContext(): ChatPageContext | undefined {
  const { pathname, search } = useLocation();
  const chatRootPath = useChatRootPath();
  const entityRef =
    new URLSearchParams(search).get(ENTITY_REF_PARAM) ?? undefined;
  return useMemo(
    () => pageContextForRoute(pathname, chatRootPath, entityRef),
    [pathname, chatRootPath, entityRef],
  );
}

/**
 * Computes the page context for a route, returning `undefined` when `pathname`
 * is inside the AI Chat plugin's own root path.
 */
export function pageContextForRoute(
  pathname: string,
  chatRootPath: string,
  entityRef?: string,
): ChatPageContext | undefined {
  if (isOnChatRootPath(pathname, chatRootPath)) {
    return undefined;
  }
  return pageContextOf(pathname, entityRef);
}

/** The page context for a path and an entity, with what does not pass the check left out. */
export function pageContextOf(
  path: string,
  entityRef?: string,
): ChatPageContext {
  return {
    path: isPagePath(path) ? path : '/',
    ...(entityRef && isEntityRef(entityRef) && { entityRef }),
  };
}
