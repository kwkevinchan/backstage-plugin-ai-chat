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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import {
  isPagePath,
  MAX_PAGE_ACTIONS,
  MAX_PAGE_LABEL_LENGTH,
  MAX_PAGE_PARAM_KEY_LENGTH,
  MAX_PAGE_ROUTE_QUERY_PARAMS,
  type ChatPageContextRoute,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DEFAULT_PAGE_CONTEXT_SETTINGS,
  type PageContextSettings,
} from '../application/page/pageContext';
import { isPlainObject, rejectUnknownKeys, trimmedText } from './readers';

const ROUTE_PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const MAX_ACTION_ID_LENGTH = 200;

/** Reads and validates `aiChat.pageContext` with defaults. */
export function readPageContextSettings(config: Config): PageContextSettings {
  const raw = config.getOptional('pageContext');
  if (raw === undefined) {
    return DEFAULT_PAGE_CONTEXT_SETTINGS;
  }
  if (!isPlainObject(raw)) {
    throw new InputError('aiChat.pageContext must be an object');
  }
  rejectUnknownKeys(raw, 'aiChat.pageContext', ['routes']);
  if (raw.routes === undefined) {
    return DEFAULT_PAGE_CONTEXT_SETTINGS;
  }
  if (!Array.isArray(raw.routes)) {
    throw new InputError('aiChat.pageContext.routes must be an array');
  }
  const routes: ChatPageContextRoute[] = [];
  for (let i = 0; i < raw.routes.length; i += 1) {
    const entry = raw.routes[i];
    const base = `aiChat.pageContext.routes[${i}]`;
    if (!isPlainObject(entry)) {
      throw new InputError(`${base} must be an object`);
    }
    rejectUnknownKeys(entry, base, ['path', 'label', 'queryParams', 'actions']);
    const path = validateRoutePath(entry.path, `${base}.path`);
    const label = validateRouteLabel(entry.label, `${base}.label`);
    const queryParams =
      entry.queryParams === undefined
        ? undefined
        : validateNames(entry.queryParams, `${base}.queryParams`, {
            noun: 'query parameter name',
            maxEntries: MAX_PAGE_ROUTE_QUERY_PARAMS,
            maxLength: MAX_PAGE_PARAM_KEY_LENGTH,
          });
    const actions = validateNames(entry.actions, `${base}.actions`, {
      noun: 'tool id',
      maxEntries: MAX_PAGE_ACTIONS,
      maxLength: MAX_ACTION_ID_LENGTH,
    });
    routes.push({
      path,
      ...(label !== undefined && { label }),
      ...(queryParams !== undefined && { queryParams }),
      actions,
    });
  }
  return { routes };
}

function validateRoutePath(raw: unknown, field: string): string {
  if (typeof raw !== 'string') {
    throw new InputError(`${field} must be a non-empty path starting with '/'`);
  }
  if (raw.includes('\u0000')) {
    throw new InputError(`${field} must not contain NUL characters`);
  }
  const trimmed = raw.trim();
  if (!trimmed || !isPagePath(trimmed)) {
    throw new InputError(
      `${field} must be a path starting with '/' with no whitespace or control characters`,
    );
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new InputError(
      `${field} must not contain query strings or fragments`,
    );
  }
  if (trimmed.includes('//')) {
    throw new InputError(`${field} must not contain empty path segments`);
  }
  const segments = trimmed.split('/').filter(s => s.length > 0);
  if (segments.length === 0) {
    throw new InputError(`${field} must include at least one path segment`);
  }
  const seenParams = new Set<string>();
  for (const segment of segments) {
    if (!segment.startsWith(':')) continue;
    const paramName = segment.slice(1);
    if (
      !ROUTE_PARAM_NAME.test(paramName) ||
      paramName.length > MAX_PAGE_PARAM_KEY_LENGTH
    ) {
      throw new InputError(
        `${field} has invalid parameter segment '${segment}'; use :name with letters, digits, '_' or '-'`,
      );
    }
    if (seenParams.has(paramName)) {
      throw new InputError(
        `${field} repeats parameter segment ':${paramName}'`,
      );
    }
    seenParams.add(paramName);
  }
  return `/${segments.join('/')}`;
}

function validateRouteLabel(raw: unknown, field: string): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new InputError(`${field} must be a non-empty string`);
  }
  return trimmedText(raw, field, MAX_PAGE_LABEL_LENGTH);
}

/** A list of names without whitespace; a repeated name is kept once. */
function validateNames(
  raw: unknown,
  field: string,
  rule: { noun: string; maxEntries: number; maxLength: number },
): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new InputError(`${field} must be a non-empty array of ${rule.noun}s`);
  }
  if (raw.length > rule.maxEntries) {
    throw new InputError(
      `${field} must have at most ${rule.maxEntries} entries, got ${raw.length}`,
    );
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (typeof entry !== 'string') {
      throw new InputError(`${field}[${i}] must be a non-empty string`);
    }
    if (entry.includes('\u0000')) {
      throw new InputError(`${field}[${i}] must not contain NUL characters`);
    }
    const trimmed = entry.trim();
    if (!trimmed || /\s/.test(trimmed)) {
      throw new InputError(
        `${field}[${i}] must be a non-empty ${rule.noun} without whitespace`,
      );
    }
    if (trimmed.length > rule.maxLength) {
      throw new InputError(
        `${field}[${i}] must be at most ${rule.maxLength} characters, got ${trimmed.length}`,
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}
