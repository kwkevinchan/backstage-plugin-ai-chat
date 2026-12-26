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

import type { ChatPageContextRoute } from './types';

/** Maximum length of a captured page title (`ChatPageContext.title`). @public */
export const MAX_PAGE_TITLE_LENGTH = 300;

/** Hard upper bound on `ChatPageContext.snapshot` length in characters. @public */
export const MAX_PAGE_SNAPSHOT_LENGTH = 8_000;

/** Default maximum length of a captured page snapshot (`aiChat.input.pageSnapshot.maxChars`). @public */
export const DEFAULT_PAGE_SNAPSHOT_MAX_CHARS = 6_000;

/** Maximum length of `ChatPageContext.label`. @public */
export const MAX_PAGE_LABEL_LENGTH = 200;

/** Maximum number of entries in `ChatPageContext.params`. @public */
export const MAX_PAGE_PARAMS = 20;

/** Maximum length of a key in `ChatPageContext.params`. @public */
export const MAX_PAGE_PARAM_KEY_LENGTH = 64;

/** Maximum length of a value in `ChatPageContext.params`. @public */
export const MAX_PAGE_PARAM_VALUE_LENGTH = 300;

/** Maximum number of action ids in `ChatPageContext.actions`. @public */
export const MAX_PAGE_ACTIONS = 20;

/** Maximum number of visible alerts in `ChatPageContext.alerts`. @public */
export const MAX_PAGE_ALERTS = 10;

/** Maximum length of one alert string in `ChatPageContext.alerts`. @public */
export const MAX_PAGE_ALERT_LENGTH = 500;

/** Maximum number of visible dialog excerpts in `ChatPageContext.dialogs`. @public */
export const MAX_PAGE_DIALOGS = 5;

/** Maximum length of one dialog excerpt in `ChatPageContext.dialogs`. @public */
export const MAX_PAGE_DIALOG_LENGTH = 800;

/** Maximum number of whitelisted query parameters in one route rule. @public */
export const MAX_PAGE_ROUTE_QUERY_PARAMS = 10;

/** Valid `:param` placeholder name inside a route path segment. */
const ROUTE_PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Built-in page-context route rules active with zero configuration. An operator
 * route in `aiChat.pageContext.routes` with the same normalized `path` replaces
 * the built-in entry.
 *
 * @public
 */
export const BUILT_IN_PAGE_CONTEXT_ROUTES: readonly ChatPageContextRoute[] =
  Object.freeze([
    {
      path: '/catalog/:namespace/:kind/:name',
      actions: ['catalog:get-catalog-entity'],
    },
    {
      path: '/docs/:namespace/:kind/:name',
      actions: ['ai-chat:knowledge.search', 'ai-chat:knowledge.read_section'],
    },
  ]);

/** Result of matching a page path against configured and built-in routes. @public */
export interface MatchedPageContextRoute {
  route: ChatPageContextRoute;
  /** Extracted `:param` values merged with whitelisted `queryParams`. */
  params: Record<string, string>;
  /** Interpolated route label when `route.label` is set. */
  label?: string;
}

/** Normalizes a route pattern path by removing redundant trailing slashes. */
function normalizeRoutePath(path: string): string {
  const segments = path.split('/').filter(s => s.length > 0);
  return `/${segments.join('/')}`;
}

/**
 * Merges operator-configured routes with {@link BUILT_IN_PAGE_CONTEXT_ROUTES}.
 * Configured routes take precedence; any built-in route whose normalized `path`
 * matches a configured route is overridden.
 *
 * @public
 */
export function resolvePageContextRoutes(
  configured?: readonly ChatPageContextRoute[],
): ChatPageContextRoute[] {
  const custom = configured ? [...configured] : [];
  const overridden = new Set(custom.map(r => normalizeRoutePath(r.path)));
  const builtIns = BUILT_IN_PAGE_CONTEXT_ROUTES.filter(
    r => !overridden.has(normalizeRoutePath(r.path)),
  );
  return [...custom, ...builtIns];
}

/**
 * Matches a page `path` against `routes` (segment-aligned prefix match so
 * sub-pages like `/catalog/default/component/payments/ci-cd` match
 * `/catalog/:namespace/:kind/:name`). When multiple routes match, the route
 * with the most segments wins (ties break by earlier declaration order).
 *
 * When `searchOrParams` is provided:
 * - A `string` (such as `location.search`) is parsed with `URLSearchParams` and
 *   only keys listed in `route.queryParams` are included.
 * - A key/value object is filtered to keys listed in `route.queryParams`.
 * Path `:param` values always override same-named query parameters.
 *
 * @public
 */
export function matchPageContextRoute(
  path: string,
  routes: readonly ChatPageContextRoute[],
  searchOrParams?: string | Readonly<Record<string, string>>,
): MatchedPageContextRoute | undefined {
  const withoutQuery = path.split(/[?#]/, 1)[0];
  const actualSegments = withoutQuery.split('/').filter(s => s.length > 0);

  let best:
    | {
        route: ChatPageContextRoute;
        pathParams: Record<string, string>;
        segmentCount: number;
      }
    | undefined;

  for (const route of routes) {
    const patternSegments = route.path.split('/').filter(s => s.length > 0);
    if (patternSegments.length === 0) continue;
    if (actualSegments.length < patternSegments.length) continue;
    if (best && patternSegments.length <= best.segmentCount) continue;

    const pathParams: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < patternSegments.length; i += 1) {
      const pat = patternSegments[i];
      const act = actualSegments[i];
      if (pat.startsWith(':')) {
        const paramName = pat.slice(1);
        if (!ROUTE_PARAM_NAME.test(paramName)) {
          matched = false;
          break;
        }
        let decoded: string;
        try {
          decoded = decodeURIComponent(act);
        } catch {
          matched = false;
          break;
        }
        if (!decoded || decoded.includes('\u0000')) {
          matched = false;
          break;
        }
        pathParams[paramName] = decoded;
      } else if (pat !== act) {
        matched = false;
        break;
      }
    }
    if (matched) {
      best = {
        route,
        pathParams,
        segmentCount: patternSegments.length,
      };
    }
  }

  if (!best) return undefined;

  const params: Record<string, string> = {};
  const allowedQuery = best.route.queryParams;
  if (allowedQuery && allowedQuery.length > 0 && searchOrParams !== undefined) {
    if (typeof searchOrParams === 'string') {
      const sp = new URLSearchParams(searchOrParams);
      for (const key of allowedQuery) {
        const value = sp.get(key);
        if (value !== null && value.length > 0 && !value.includes('\u0000')) {
          params[key] = value;
        }
      }
    } else {
      for (const key of allowedQuery) {
        const value = searchOrParams[key];
        if (
          typeof value === 'string' &&
          value.length > 0 &&
          !value.includes('\u0000')
        ) {
          params[key] = value;
        }
      }
    }
  }
  for (const [k, v] of Object.entries(best.pathParams)) {
    params[k] = v;
  }

  const label = best.route.label
    ? best.route.label.replace(/:([A-Za-z_][A-Za-z0-9_-]*)/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(params, name)
          ? params[name]
          : match,
      )
    : undefined;

  return {
    route: best.route,
    params,
    ...(label ? { label } : {}),
  };
}

const KIND = /^[A-Za-z][A-Za-z0-9]*$/;
// The rules of `KubernetesValidatorFunctions` of `@backstage/catalog-model`.
const NAMESPACE = /^[a-z0-9]+(?:-+[a-z0-9]+)*$/;
const NAME = /^([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9]$/;

/**
 * Whether a text is an entity reference in the form of the catalog:
 * `[kind:][namespace/]name`, each part with the characters and the length (63)
 * that `@backstage/catalog-model` allows (`KubernetesValidatorFunctions`). The page of a message is given by the client and read
 * by the model, so both sides check it with this and with `isPagePath`.
 *
 * @public
 */
export function isEntityRef(value: string): boolean {
  if (value.length > 255) return false;
  const match = /^(?:([^:/]+):)?(?:([^:/]+)\/)?([^:/]+)$/.exec(value);
  if (!match) return false;
  const [, kind, namespace, name] = match;
  return (
    (kind === undefined || (kind.length <= 63 && KIND.test(kind))) &&
    (namespace === undefined ||
      (namespace.length <= 63 && NAMESPACE.test(namespace))) &&
    name.length <= 63 &&
    NAME.test(name)
  );
}

/**
 * Whether a text is the path of a page: it starts with `/`, has no blank and
 * no control character, and is at most 2000 characters long.
 *
 * @public
 */
export function isPagePath(value: string): boolean {
  return value.length <= 2000 && /^\/[^\s\p{C}]*$/u.test(value);
}
