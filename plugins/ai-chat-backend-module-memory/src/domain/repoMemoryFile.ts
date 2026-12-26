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

/**
 * Number of days after `last_verified` before a repository memory file is
 * marked as stale (exclusive of exactly 180 days).
 *
 * @public
 */
export const REPO_MEMORY_STALE_DAYS = 180;

/**
 * Parsed `.ai-chat/memory/*.md` repository memory file.
 *
 * @public
 */
export interface ParsedRepoMemoryFile {
  name: string;
  paths: string[];
  lastVerified: string;
  title?: string;
  body: string;
  stale: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MEMORY_FILE_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}\.md$/;

function utcDateString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

/**
 * Returns `true` when `lastVerified` (`YYYY-MM-DD`) is strictly more than
 * {@link REPO_MEMORY_STALE_DAYS} (180) days before `today` (UTC).
 *
 * @public
 */
export function isRepoMemoryStale(
  lastVerified: string,
  today: Date = new Date(),
): boolean {
  const todayStr = utcDateString(today);
  if (!isValidIsoDate(lastVerified) || !isValidIsoDate(todayStr)) return false;
  const thenMs = Date.parse(`${lastVerified}T00:00:00Z`);
  const nowMs = Date.parse(`${todayStr}T00:00:00Z`);
  const days = (nowMs - thenMs) / (24 * 3600 * 1000);
  return days > REPO_MEMORY_STALE_DAYS;
}

function isValidMemoryGlob(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 256) return false;
  if (
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    trimmed.includes('..')
  ) {
    return false;
  }
  return true;
}

/**
 * Matches a repository-relative path against a simple glob (`*`, `**`, `?`).
 * Follows the repository memory format: a trailing `/` means `/**`, and
 * `dir/**` matches both `dir` itself and paths inside `dir/`.
 *
 * @public
 */
export function matchesRepoMemoryGlob(
  pattern: string,
  candidatePath: string,
): boolean {
  if (!isValidMemoryGlob(pattern)) return false;
  let normPattern = pattern.trim().replace(/^\.\//, '').replace(/^\/+/, '');
  if (normPattern.endsWith('/')) {
    normPattern = `${normPattern}**`;
  }
  const normPath = candidatePath
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');

  let re = '^';
  let i = 0;
  while (i < normPattern.length) {
    const ch = normPattern[i];
    if (
      ch === '/' &&
      normPattern[i + 1] === '*' &&
      normPattern[i + 2] === '*' &&
      i + 3 === normPattern.length
    ) {
      // Trailing `/**` matches both `dir` itself and anything inside `dir/`.
      re += '(?:/.*)?';
      i += 3;
      continue;
    }
    if (ch === '*' && normPattern[i + 1] === '*') {
      if (normPattern[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 3;
      } else {
        re += '.*';
        i += 2;
      }
      continue;
    }
    if (ch === '*') {
      re += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      re += '[^/]';
      i += 1;
      continue;
    }
    re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  re += '$';
  return new RegExp(re).test(normPath);
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
    } catch {
      // Fall back to single-pass YAML double-quoted unescaping for sequences
      // that are valid YAML but not strict JSON.
    }
    return trimmed.slice(1, -1).replace(/\\(.)/g, (_match, ch: string) => {
      switch (ch) {
        case 'n':
          return '\n';
        case 'r':
          return '\r';
        case 't':
          return '\t';
        case '"':
          return '"';
        case '\\':
          return '\\';
        default:
          return `\\${ch}`;
      }
    });
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/**
 * Parses a `.ai-chat/memory/*.md` file with YAML frontmatter (`paths`,
 * `last_verified`, optional `title`). Returns `undefined` when the file name
 * or frontmatter is invalid.
 *
 * @public
 */
export function parseRepoMemoryFile(
  fileName: string,
  rawContent: string,
  today: Date = new Date(),
): ParsedRepoMemoryFile | undefined {
  const baseName = fileName.split('/').pop() ?? '';
  if (!MEMORY_FILE_NAME_RE.test(baseName)) {
    return undefined;
  }

  const normalized = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return undefined;

  const frontmatter = match[1];
  const body = match[2].trim();
  if (!body) return undefined;

  const paths: string[] = [];
  let lastVerified: string | undefined;
  let title: string | undefined;
  let inPathsList = false;

  for (const rawLine of frontmatter.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (inPathsList && line.startsWith('- ')) {
      const val = unquoteYamlScalar(line.slice(2));
      if (val) paths.push(val);
      continue;
    }
    inPathsList = false;

    const kv = line.match(/^([a-z_]+)\s*:\s*(.*)$/i);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const rawVal = kv[2].trim();

    if (key === 'paths') {
      if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
        const inner = rawVal.slice(1, -1);
        for (const item of inner.split(',')) {
          const cleaned = unquoteYamlScalar(item);
          if (cleaned) paths.push(cleaned);
        }
      } else if (rawVal) {
        const cleaned = unquoteYamlScalar(rawVal);
        if (cleaned) paths.push(cleaned);
      } else {
        inPathsList = true;
      }
      continue;
    }

    if (key === 'last_verified') {
      lastVerified = unquoteYamlScalar(rawVal);
      continue;
    }

    if (key === 'title') {
      title = unquoteYamlScalar(rawVal).slice(0, 120) || undefined;
    }
  }

  if (
    paths.length === 0 ||
    !paths.every(isValidMemoryGlob) ||
    !lastVerified ||
    !isValidIsoDate(lastVerified)
  ) {
    return undefined;
  }

  return {
    name: baseName,
    paths,
    lastVerified,
    ...(title ? { title } : {}),
    body: body.slice(0, 4000),
    stale: isRepoMemoryStale(lastVerified, today),
  };
}
