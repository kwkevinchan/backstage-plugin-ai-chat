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
import {
  isOnChatRootPath,
  useChatRootPath,
  useIsChatPageMounted,
} from './useChatRootPath';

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
  const chatPageMounted = useIsChatPageMounted();
  const entityRef =
    new URLSearchParams(search).get(ENTITY_REF_PARAM) ?? undefined;
  return useMemo(
    () =>
      chatPageMounted
        ? undefined
        : pageContextForRoute(pathname, chatRootPath, entityRef),
    [chatPageMounted, pathname, chatRootPath, entityRef],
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

const ENTITY_PATH_ROOTS: ReadonlySet<string> = new Set(['catalog', 'docs']);

/**
 * Extracts a canonical Backstage entity reference (`<kind>:<namespace>/<name>`)
 * from standard Catalog (`/catalog/:namespace/:kind/:name[/...]`) or TechDocs
 * (`/docs/:namespace/:kind/:name[/...]`) routes. Each segment is URI-decoded
 * and validated with `isEntityRef`. Returns `undefined` when the path does not
 * match or fails validation.
 */
export function entityRefFromPath(path: string): string | undefined {
  const withoutQuery = path.split(/[?#]/, 1)[0];
  const segments = withoutQuery
    .split('/')
    .filter(segment => segment.length > 0);
  if (segments.length < 4 || !ENTITY_PATH_ROOTS.has(segments[0])) {
    return undefined;
  }
  let namespace: string;
  let kind: string;
  let name: string;
  try {
    namespace = decodeURIComponent(segments[1]);
    kind = decodeURIComponent(segments[2]);
    name = decodeURIComponent(segments[3]);
  } catch {
    return undefined;
  }
  if (
    namespace.includes(':') ||
    namespace.includes('/') ||
    kind.includes(':') ||
    kind.includes('/') ||
    name.includes(':') ||
    name.includes('/')
  ) {
    return undefined;
  }
  const candidate = `${kind.toLowerCase()}:${namespace.toLowerCase()}/${name}`;
  return isEntityRef(candidate) ? candidate : undefined;
}

/**
 * The page context for a path and an entity, with what does not pass the check
 * left out. An explicit valid `entityRef` takes precedence; otherwise standard
 * Catalog and TechDocs routes are parsed for their entity reference.
 */
export function pageContextOf(
  path: string,
  entityRef?: string,
): ChatPageContext {
  const validPath = isPagePath(path) ? path : '/';
  const resolvedEntityRef =
    entityRef && isEntityRef(entityRef)
      ? entityRef
      : entityRefFromPath(validPath);
  return {
    path: validPath,
    ...(resolvedEntityRef && { entityRef: resolvedEntityRef }),
  };
}
