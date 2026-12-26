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

// The text of a page snapshot: its sections share the characters that the
// snapshot may have, and long texts are cut.

const TRUNCATED_SUFFIX = '\n[truncated]';
const LOG_OMITTED_MARKER = '[... omitted ...]';
const VISIBLE_EXCERPT_NOTE =
  '[Visible page excerpt only; unselected tabs or collapsed panels may not appear.]';

/** Proportional section budgets (sum = 6000, matching DEFAULT_PAGE_SNAPSHOT_MAX_CHARS). */
const SECTION_WEIGHTS = {
  dialogs: 800,
  alerts: 800,
  headings: 600,
  tables: 1400,
  logs: 1000,
  content: 1400,
} as const;

const TOTAL_SECTION_WEIGHT =
  SECTION_WEIGHTS.dialogs +
  SECTION_WEIGHTS.alerts +
  SECTION_WEIGHTS.headings +
  SECTION_WEIGHTS.tables +
  SECTION_WEIGHTS.logs +
  SECTION_WEIGHTS.content;

const LOG_ERROR_PATTERN = /error|fail|exception|fatal|timeout|panic/i;

function clampText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= TRUNCATED_SUFFIX.length) {
    return text.slice(0, maxChars);
  }
  return `${text
    .slice(0, maxChars - TRUNCATED_SUFFIX.length)
    .trimEnd()}${TRUNCATED_SUFFIX}`;
}

/**
 * Truncates log/code text while prioritizing lines containing error keywords
 * (`error`, `fail`, `exception`, `fatal`, `timeout`, `panic`) and tail lines
 * so stack traces at the end of long logs are preserved.
 */
function truncateLogText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= TRUNCATED_SUFFIX.length + LOG_OMITTED_MARKER.length) {
    return clampText(text, maxChars);
  }

  const lines = text.split('\n');
  if (lines.length <= 1) {
    // Single very long line: keep the tail when it contains an error or in general.
    const keepLen = maxChars - LOG_OMITTED_MARKER.length - 1;
    if (keepLen <= 0) return clampText(text, maxChars);
    return `${LOG_OMITTED_MARKER}\n${text.slice(text.length - keepLen)}`;
  }

  const renderIndices = (indices: ReadonlySet<number>): string => {
    const sorted = [...indices].sort((a, b) => a - b);
    const out: string[] = [];
    let prev = -1;
    for (const idx of sorted) {
      if (idx > prev + 1) {
        out.push(LOG_OMITTED_MARKER);
      }
      out.push(lines[idx]);
      prev = idx;
    }
    if (prev < lines.length - 1) {
      out.push(LOG_OMITTED_MARKER);
    }
    return out.join('\n');
  };

  const kept = new Set<number>();
  const tryAdd = (idx: number, limit: number): boolean => {
    if (kept.has(idx)) return true;
    kept.add(idx);
    if (renderIndices(kept).length <= limit) {
      return true;
    }
    kept.delete(idx);
    return false;
  };

  // Reserve room for error-keyword lines (newest first), leaving at least
  // min(40%, 200) chars for tail lines below them.
  const errorBudget = Math.max(Math.floor(maxChars * 0.6), maxChars - 200);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (LOG_ERROR_PATTERN.test(lines[i])) {
      tryAdd(i, errorBudget);
    }
  }

  // Fill remaining budget from the tail backwards (keeps final stack traces/output).
  // Stop after a few consecutive lines fail to fit so large logs do not scan back
  // to unrelated short lines near the top.
  let tailMisses = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!kept.has(i)) {
      if (tryAdd(i, maxChars)) {
        tailMisses = 0;
      } else {
        tailMisses += 1;
        if (tailMisses >= 3 || renderIndices(kept).length >= maxChars - 20) {
          break;
        }
      }
    }
  }

  if (kept.size === 0) {
    let targetLine = lines[lines.length - 1];
    for (let i = lines.length - 1; i >= 0; i--) {
      if (LOG_ERROR_PATTERN.test(lines[i])) {
        targetLine = lines[i];
        break;
      }
    }
    const keepLen = maxChars - LOG_OMITTED_MARKER.length - 1;
    if (keepLen <= 0) return clampText(targetLine, maxChars);
    return `${LOG_OMITTED_MARKER}\n${targetLine.slice(-keepLen)}`;
  }
  const rendered = renderIndices(kept);
  return rendered.length <= maxChars ? rendered : clampText(rendered, maxChars);
}

interface RawSection {
  heading: string;
  body: string;
  weight: number;
  isLog?: boolean;
}

/**
 * Allocates `available` characters across non-empty sections proportionally to
 * their weights, pooling unused characters from empty or short sections and
 * rolling them over to remaining sections that still exceed their quota.
 */
function formatSectionsWithQuotas(
  sections: readonly RawSection[],
  available: number,
): string[] {
  const nonEmpty = sections.filter(s => s.body.length > 0);
  if (nonEmpty.length === 0) return [];

  const separatorCost = 2 * (nonEmpty.length - 1);
  const poolBudget = Math.max(0, available - separatorCost);

  const fullTexts = nonEmpty.map(s => `## ${s.heading}\n${s.body}`);
  const totalFull = fullTexts.reduce((sum, t) => sum + t.length, 0);
  if (totalFull <= poolBudget) {
    return fullTexts;
  }

  // Start each non-empty section with its proportional share of the full 6000 weight;
  // empty sections contribute their entire base weight to `surplus` immediately.
  const quotas = nonEmpty.map(s =>
    Math.floor((poolBudget * s.weight) / TOTAL_SECTION_WEIGHT),
  );
  let surplus = poolBudget - quotas.reduce((sum, q) => sum + q, 0);

  // Iteratively reclaim unused budget from sections that fit within their quota
  // and redistribute surplus proportionally to sections that still need more.
  const satisfied = nonEmpty.map(() => false);
  for (;;) {
    let reclaimed = 0;
    for (let i = 0; i < nonEmpty.length; i++) {
      if (!satisfied[i] && fullTexts[i].length <= quotas[i]) {
        reclaimed += quotas[i] - fullTexts[i].length;
        quotas[i] = fullTexts[i].length;
        satisfied[i] = true;
      }
    }
    surplus += reclaimed;
    if (surplus <= 0) break;

    const needy: number[] = [];
    let needyWeight = 0;
    for (let i = 0; i < nonEmpty.length; i++) {
      if (!satisfied[i]) {
        needy.push(i);
        needyWeight += nonEmpty[i].weight;
      }
    }
    if (needy.length === 0 || needyWeight === 0) break;

    let distributed = 0;
    for (const i of needy) {
      const add = Math.floor((surplus * nonEmpty[i].weight) / needyWeight);
      quotas[i] += add;
      distributed += add;
    }
    const remainder = surplus - distributed;
    if (remainder > 0) {
      // Give any rounding remainder to the last needy section (typically Content).
      quotas[needy[needy.length - 1]] += remainder;
    }
    surplus = 0;

    // Check if distributing surplus satisfied any new section; if not, stop.
    let newlySatisfied = false;
    for (const i of needy) {
      if (fullTexts[i].length <= quotas[i]) {
        newlySatisfied = true;
        break;
      }
    }
    if (!newlySatisfied) break;
  }

  return nonEmpty.map((section, i) => {
    const quota = quotas[i];
    if (fullTexts[i].length <= quota) return fullTexts[i];
    const header = `## ${section.heading}\n`;
    if (quota <= header.length) {
      return clampText(fullTexts[i], Math.max(0, quota));
    }
    const bodyQuota = quota - header.length;
    const truncatedBody = section.isLog
      ? truncateLogText(section.body, bodyQuota)
      : clampText(section.body, bodyQuota);
    return `${header}${truncatedBody}`;
  });
}

/** The different texts of a list, each cut, up to `maxItems`. */
export function dedupeAndCap(
  items: readonly string[],
  maxItems: number,
  maxItemChars: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    if (out.length >= maxItems) break;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const capped =
      trimmed.length > maxItemChars ? trimmed.slice(0, maxItemChars) : trimmed;
    if (seen.has(capped)) continue;
    seen.add(capped);
    out.push(capped);
  }
  return out;
}

function bodyOf(entries: readonly string[]): string {
  return entries
    .map(entry => entry.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * The snapshot of a page from the texts that were found on it, within
 * `maxChars`. `undefined` when nothing was found.
 */
export function formatPageSnapshot(
  found: Record<keyof typeof SECTION_WEIGHTS, readonly string[]>,
  maxChars: number,
): string | undefined {
  const sections: RawSection[] = [
    {
      heading: 'Open Dialogs',
      body: bodyOf(found.dialogs),
      weight: SECTION_WEIGHTS.dialogs,
    },
    {
      heading: 'Alerts & Errors',
      body: bodyOf(found.alerts),
      weight: SECTION_WEIGHTS.alerts,
    },
    {
      heading: 'Headings',
      body: bodyOf(found.headings),
      weight: SECTION_WEIGHTS.headings,
    },
    {
      heading: 'Tables',
      body: bodyOf(found.tables),
      weight: SECTION_WEIGHTS.tables,
    },
    {
      heading: 'Logs & Code',
      body: bodyOf(found.logs),
      weight: SECTION_WEIGHTS.logs,
      isLog: true,
    },
    {
      heading: 'Content',
      body: bodyOf(found.content),
      weight: SECTION_WEIGHTS.content,
    },
  ];
  if (!sections.some(section => section.body.length > 0)) return undefined;

  const includeNote = maxChars >= VISIBLE_EXCERPT_NOTE.length + 40;
  const bodyBudget = includeNote
    ? maxChars - VISIBLE_EXCERPT_NOTE.length - 2
    : maxChars;
  const formattedSections = formatSectionsWithQuotas(sections, bodyBudget);
  const parts = includeNote
    ? [VISIBLE_EXCERPT_NOTE, ...formattedSections]
    : formattedSections;
  const combined = parts.join('\n\n').trim();
  return combined ? clampText(combined, maxChars) : undefined;
}
