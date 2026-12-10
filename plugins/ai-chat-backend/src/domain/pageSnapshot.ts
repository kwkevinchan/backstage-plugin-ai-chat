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

import type { PageContext } from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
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

const PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_TOKEN =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi;
const KNOWN_API_KEYS =
  /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pous]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16})\b/g;
const INLINE_SECRET_ASSIGNMENT =
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|authorization)\b(\s*[:=]\s*)(?:"[^"\r\n]{4,}"|'[^'\r\n]{4,}'|[^\s,;'"`]{6,})/gi;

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

/**
 * Sanitizes client-supplied `PageContext` according to administrator settings:
 * - When `settings.enabled` is false, strips `title` and `snapshot`, keeping
 *   only `path` and `entityRef`.
 * - When enabled, redacts secrets/credentials and enforces `settings.maxChars`
 *   (hard-capped at `MAX_PAGE_SNAPSHOT_LENGTH`).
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

  return {
    ...base,
    ...(title ? { title } : {}),
    ...(snapshot ? { snapshot } : {}),
  };
}
