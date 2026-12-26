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

import type { JsonValue, PageContext } from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  MAX_PAGE_ACTIONS,
  MAX_PAGE_ALERT_LENGTH,
  MAX_PAGE_ALERTS,
  MAX_PAGE_DIALOG_LENGTH,
  MAX_PAGE_DIALOGS,
  MAX_PAGE_LABEL_LENGTH,
  MAX_PAGE_PARAM_KEY_LENGTH,
  MAX_PAGE_PARAM_VALUE_LENGTH,
  MAX_PAGE_PARAMS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { REDACTED } from './toolOutput';

/** Settings controlling `ChatPageContext.snapshot` (`aiChat.input.pageSnapshot`). */
export type PageSnapshotSettings = {
  enabled: boolean;
  maxChars: number;
};

export const DEFAULT_PAGE_SNAPSHOT_SETTINGS: PageSnapshotSettings = {
  enabled: true,
  maxChars: DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
};

const TRUNCATED_SUFFIX = '\n[truncated]';
const MAX_DATA_DEPTH = 6;
const MAX_DATA_ARRAY_ITEMS = 50;
const MAX_DATA_OBJECT_KEYS = 50;
const MAX_ACTION_ID_LENGTH = 200;

const PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_TOKEN =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi;
const KNOWN_API_KEYS =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pous]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16})\b/g;
const INLINE_SECRET_ASSIGNMENT =
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|authorization)\b(\s*[:=]\s*)(?:"[^"\r\n]{4,}"|'[^'\r\n]{4,}'|[^\s,;'"`]{6,})/gi;
const SENSITIVE_KEY_NAME =
  /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|authorization)$/i;

/**
 * Redacts known principal secrets and common credential / secret patterns from
 * captured page text before persistence or model submission.
 */
export function redactPageText(
  text: string,
  secrets: readonly string[] = [],
): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 8) {
      out = out.split(secret).join(REDACTED);
    }
  }
  return out
    .replace(PEM_PRIVATE_KEY, REDACTED)
    .replace(JWT_TOKEN, REDACTED)
    .replace(BEARER_TOKEN, `Bearer ${REDACTED}`)
    .replace(KNOWN_API_KEYS, REDACTED)
    .replace(INLINE_SECRET_ASSIGNMENT, `$1$2${REDACTED}`);
}

function clampText(
  text: string,
  maxChars: number,
  withMarker: boolean,
): string {
  if (text.length <= maxChars) return text;
  if (!withMarker || maxChars <= TRUNCATED_SUFFIX.length) {
    return text.slice(0, maxChars);
  }
  return `${text
    .slice(0, maxChars - TRUNCATED_SUFFIX.length)
    .trimEnd()}${TRUNCATED_SUFFIX}`;
}

function sanitizeStringList(
  values: readonly string[] | undefined,
  maxItems: number,
  maxItemChars: number,
  secrets: readonly string[],
): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    if (out.length >= maxItems) break;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const cleaned = clampText(
      redactPageText(trimmed, secrets),
      maxItemChars,
      false,
    );
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeParams(
  params: Readonly<Record<string, string>> | undefined,
  secrets: readonly string[],
): Record<string, string> | undefined {
  if (!params) return undefined;
  const entries: Array<[string, string]> = [];
  for (const [rawKey, rawValue] of Object.entries(params)) {
    if (entries.length >= MAX_PAGE_PARAMS) break;
    const trimmedKey = rawKey.trim();
    const key = redactPageText(trimmedKey, secrets).slice(
      0,
      MAX_PAGE_PARAM_KEY_LENGTH,
    );
    if (!key) continue;
    const isSensitive =
      SENSITIVE_KEY_NAME.test(trimmedKey) || SENSITIVE_KEY_NAME.test(key);
    const trimmedValue = rawValue.trim();
    if (!trimmedValue) continue;
    const value = isSensitive
      ? REDACTED
      : clampText(
          redactPageText(trimmedValue, secrets),
          MAX_PAGE_PARAM_VALUE_LENGTH,
          false,
        );
    if (!value) continue;
    entries.push([key, value]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function sanitizeActions(
  actions: readonly string[] | undefined,
): string[] | undefined {
  if (!actions || actions.length === 0) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of actions) {
    if (out.length >= MAX_PAGE_ACTIONS) break;
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed.length > MAX_ACTION_ID_LENGTH ||
      seen.has(trimmed)
    ) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

function redactJsonValue(
  value: JsonValue,
  secrets: readonly string[],
  depth: number,
): JsonValue {
  if (typeof value === 'string') {
    return redactPageText(value, secrets);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (depth >= MAX_DATA_DEPTH) {
    return '[truncated]';
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_DATA_ARRAY_ITEMS)
      .map(item => redactJsonValue(item, secrets, depth + 1));
  }
  const entries: Array<[string, JsonValue]> = [];
  for (const [rawKey, rawValue] of Object.entries(value)) {
    if (entries.length >= MAX_DATA_OBJECT_KEYS) break;
    const safeKey = redactPageText(rawKey, secrets);
    const isSensitive =
      SENSITIVE_KEY_NAME.test(rawKey.trim()) ||
      SENSITIVE_KEY_NAME.test(safeKey.trim());
    entries.push([
      safeKey,
      isSensitive ? REDACTED : redactJsonValue(rawValue, secrets, depth + 1),
    ]);
  }
  return Object.fromEntries(entries);
}

function sanitizeData(
  data: JsonValue | undefined,
  maxChars: number,
  secrets: readonly string[],
): JsonValue | undefined {
  if (data === undefined) return undefined;
  const redacted = redactJsonValue(data, secrets, 0);
  if (typeof redacted === 'string') {
    const trimmed = redacted.trim();
    return trimmed ? clampText(trimmed, maxChars, true) : undefined;
  }
  const serialized = JSON.stringify(redacted);
  if (serialized.length <= maxChars) {
    return redacted;
  }
  return clampText(serialized, maxChars, true);
}

/**
 * Sanitizes client-supplied `PageContext` according to administrator settings:
 * - When `settings.enabled` is false, strips captured DOM content (`title`,
 *   `snapshot`, `alerts`, `dialogs`, `data`), keeping `path` and `entityRef`.
 * - When enabled, redacts secrets/credentials and enforces `settings.maxChars`
 *   (hard-capped at `MAX_PAGE_SNAPSHOT_LENGTH`) as well as per-field limits.
 */
export function sanitizePageContext(
  page: PageContext | undefined,
  settings: PageSnapshotSettings = DEFAULT_PAGE_SNAPSHOT_SETTINGS,
  secrets: readonly string[] = [],
): PageContext | undefined {
  if (!page) return undefined;
  const base: PageContext = {
    path: page.path,
    ...(page.entityRef !== undefined && { entityRef: page.entityRef }),
  };
  if (!settings.enabled) {
    return base;
  }

  const maxChars = Math.min(
    MAX_PAGE_SNAPSHOT_LENGTH,
    Math.max(1, settings.maxChars),
  );
  const rawTitle = page.title?.trim();
  const title = rawTitle
    ? clampText(redactPageText(rawTitle, secrets), MAX_PAGE_TITLE_LENGTH, false)
    : undefined;
  const rawSnapshot = page.snapshot?.trim();
  const snapshot = rawSnapshot
    ? clampText(redactPageText(rawSnapshot, secrets), maxChars, true)
    : undefined;
  const rawLabel = page.label?.trim();
  const label = rawLabel
    ? clampText(redactPageText(rawLabel, secrets), MAX_PAGE_LABEL_LENGTH, false)
    : undefined;
  const params = sanitizeParams(page.params, secrets);
  const actions = sanitizeActions(page.actions);
  const alerts = sanitizeStringList(
    page.alerts,
    MAX_PAGE_ALERTS,
    MAX_PAGE_ALERT_LENGTH,
    secrets,
  );
  const dialogs = sanitizeStringList(
    page.dialogs,
    MAX_PAGE_DIALOGS,
    MAX_PAGE_DIALOG_LENGTH,
    secrets,
  );
  const data = sanitizeData(page.data, maxChars, secrets);

  return {
    ...base,
    ...(title ? { title } : {}),
    ...(snapshot ? { snapshot } : {}),
    ...(label ? { label } : {}),
    ...(params ? { params } : {}),
    ...(actions ? { actions } : {}),
    ...(alerts ? { alerts } : {}),
    ...(dialogs ? { dialogs } : {}),
    ...(data !== undefined ? { data } : {}),
  };
}
