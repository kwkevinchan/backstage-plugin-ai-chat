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

import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  MAX_PAGE_ALERT_LENGTH,
  MAX_PAGE_ALERTS,
  MAX_PAGE_DIALOG_LENGTH,
  MAX_PAGE_DIALOGS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

export interface SerializedPageSnapshot {
  title?: string;
  snapshot?: string;
  alerts?: string[];
  dialogs?: string[];
}

export interface SerializeCurrentPageOptions {
  /** Maximum characters for `snapshot` (clamped to `MAX_PAGE_SNAPSHOT_LENGTH`). */
  maxChars?: number;
  /** Document to inspect; defaults to global `document`. */
  doc?: Document;
  /**
   * `'full'` (default) captures all 6 structured sections into `snapshot`.
   * `'lightweight'` skips scanning headings, tables, logs, and `<main>`
   * content, returning only `title`, `alerts`, and `dialogs`.
   */
  mode?: 'full' | 'lightweight';
}

const TRUNCATED_SUFFIX = '\n[truncated]';
const LOG_OMITTED_MARKER = '[... omitted ...]';
const VISIBLE_EXCERPT_NOTE =
  '[Visible page excerpt only; unselected tabs or collapsed panels may not appear.]';

/** Maximum URL length retained inline as `[text](url)` before falling back to plain text. */
const MAX_LINK_URL_LENGTH = 200;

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

const DIALOG_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], .MuiDrawer-paper';
const ALERT_SELECTOR =
  '[role="alert"], [aria-live="assertive"], .MuiAlert-root';
const HEADING_SELECTOR = 'h1, h2, h3';
const TABLE_SELECTOR = 'table';
const LOG_SELECTOR =
  'pre, [role="log"], [data-testid="log-viewer"], [class*="LogViewer-root"], [class*="BackstageLogViewer"]';

const EXCLUDED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'SVG',
  'TEMPLATE',
  'IFRAME',
  'CANVAS',
  'AUDIO',
  'VIDEO',
  'OBJECT',
  'EMBED',
]);

// eslint-disable-next-line no-control-regex
const UNSAFE_URL_CHARS = /[\s\u0000-\u001f\u007f-\u009f]/;

function isHiddenElement(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (EXCLUDED_TAGS.has(tag)) return true;
  if (el.hasAttribute('data-ai-chat-root')) return true;
  if (el.hasAttribute('data-ai-chat-ignore')) return true;
  if (el.hasAttribute('hidden')) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (
    tag === 'INPUT' &&
    ['password', 'hidden'].includes(
      (el.getAttribute('type') ?? '').toLowerCase(),
    )
  ) {
    return true;
  }
  const htmlEl = el as HTMLElement;
  if (htmlEl.style) {
    if (
      htmlEl.style.display === 'none' ||
      htmlEl.style.visibility === 'hidden'
    ) {
      return true;
    }
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
  ) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return true;
    }
  }
  return false;
}

/** Walks up the DOM tree, crossing open ShadowRoot boundaries via `root.host`. */
function parentElementAcrossShadow(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode?.();
  if (root && 'host' in root && root.host instanceof Element) {
    return root.host;
  }
  return null;
}

function isExcludedByAncestor(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    if (isHiddenElement(current)) return true;
    current = parentElementAcrossShadow(current);
  }
  return false;
}

function isInsideCaptured(
  el: Element,
  captured: ReadonlySet<Element>,
): boolean {
  let current: Element | null = el;
  while (current) {
    if (captured.has(current)) return true;
    current = parentElementAcrossShadow(current);
  }
  return false;
}

/**
 * Traverses `root` in document order, descending into open `shadowRoot` trees
 * while pruning excluded/hidden subtrees early.
 */
function queryAllAcrossShadow(root: Element, selector: string): Element[] {
  const matches: Element[] = [];
  const visit = (container: ParentNode) => {
    const children = container.children;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (isHiddenElement(el)) continue;
      if (el.matches(selector)) {
        matches.push(el);
      }
      if (el.shadowRoot) {
        visit(el.shadowRoot);
      }
      visit(el);
    }
  };
  if (!isHiddenElement(root)) {
    if (root.matches(selector)) matches.push(root);
    if (root.shadowRoot) visit(root.shadowRoot);
    visit(root);
  }
  return matches;
}

function normalizeInline(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function normalizeBlock(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Returns a safe link URL for `[text](url)` output, keeping only same-origin
 * relative paths starting with a single `/` or `http:` / `https:` URLs within
 * {@link MAX_LINK_URL_LENGTH}. Drops anchors (`#...`), `javascript:`, `data:`,
 * `mailto:`, protocol-relative (`//...`), and overlong URLs.
 */
function safeLinkHref(rawHref: string | null): string | undefined {
  if (!rawHref) return undefined;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.length > MAX_LINK_URL_LENGTH) return undefined;
  if (trimmed.startsWith('#') || UNSAFE_URL_CHARS.test(trimmed)) {
    return undefined;
  }
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? undefined : trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Collects visible text from an element subtree (including open Shadow DOM),
 * formatting safe links as `[text](url)` and skipping excluded nodes and
 * password inputs.
 */
function visibleTextOf(
  root: Element,
  skipRoots?: ReadonlySet<Element>,
): string {
  const parts: string[] = [];

  function walkChildren(container: ParentNode, hostLightFallback?: Element) {
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1 && (child as Element).tagName === 'SLOT') {
        const slot = child as HTMLSlotElement;
        if (skipRoots?.has(slot) || isHiddenElement(slot)) {
          continue;
        }
        if (typeof slot.assignedNodes === 'function') {
          for (const node of slot.assignedNodes({ flatten: true })) {
            walk(node);
          }
        } else if (
          !slot.getAttribute('name') &&
          hostLightFallback &&
          hostLightFallback.childNodes.length > 0
        ) {
          for (
            let light = hostLightFallback.firstChild;
            light;
            light = light.nextSibling
          ) {
            walk(light);
          }
        } else {
          for (
            let fallback = slot.firstChild;
            fallback;
            fallback = fallback.nextSibling
          ) {
            walk(fallback);
          }
        }
        continue;
      }
      walk(child, hostLightFallback);
    }
  }

  function walk(node: Node, hostLightFallback?: Element) {
    if (node.nodeType === 3 /* TEXT_NODE */) {
      const value = node.nodeValue ?? '';
      if (value.trim().length > 0) {
        parts.push(value);
      }
      return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const el = node as Element;
    if (skipRoots?.has(el)) return;
    if (isHiddenElement(el)) return;
    if (el.tagName === 'BR') {
      parts.push('\n');
      return;
    }
    if (el.tagName === 'A' && el !== root) {
      const linkText = normalizeInline(visibleTextOf(el, skipRoots));
      if (!linkText) return;
      const href = safeLinkHref(el.getAttribute('href'));
      if (href && href !== linkText) {
        parts.push(`[${linkText}](${href})`);
      } else {
        parts.push(linkText);
      }
      return;
    }
    const isBlock =
      el.tagName === 'P' ||
      el.tagName === 'DIV' ||
      el.tagName === 'LI' ||
      el.tagName === 'TR' ||
      el.tagName === 'PRE' ||
      el.tagName === 'SECTION' ||
      el.tagName === 'ARTICLE' ||
      /^H[1-6]$/.test(el.tagName);
    if (isBlock && parts.length > 0) parts.push('\n');
    if (el.shadowRoot) {
      walkChildren(el.shadowRoot, el);
    } else {
      walkChildren(el, hostLightFallback);
    }
    if (isBlock) parts.push('\n');
  }

  walk(root);
  return normalizeBlock(parts.join(' ').replace(/ *\n */g, '\n'));
}

function serializeTable(table: Element): string {
  const rows: string[] = [];
  const trList = queryAllAcrossShadow(table, 'tr');
  for (const tr of trList) {
    if (isExcludedByAncestor(tr)) continue;
    const cells: string[] = [];
    const cellList = queryAllAcrossShadow(tr, 'th, td');
    for (const cell of cellList) {
      // Only include cells directly belonging to this row (avoid nested table double-count).
      if (cell.closest('tr') !== tr) continue;
      if (isHiddenElement(cell)) continue;
      const text = normalizeInline(visibleTextOf(cell));
      if (text) cells.push(text);
    }
    if (cells.length > 0) {
      rows.push(`| ${cells.join(' | ')} |`);
    }
  }
  return rows.join('\n');
}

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

function isNavigationDrawer(el: Element): boolean {
  return (
    el.matches('.MuiDrawer-paper') &&
    !el.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') &&
    (el.getAttribute('role') === 'navigation' || el.closest('nav') !== null)
  );
}

function dedupeAndCap(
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

/**
 * Extracts a structured visible text outline from the current Backstage page
 * at send/insert/queue time. Strictly excludes AI Chat's own containers
 * (`[data-ai-chat-root]`), `[data-ai-chat-ignore]`, password inputs, hidden
 * and `aria-hidden="true"` nodes, and non-content elements (`script`, `style`,
 * `svg`, etc.). Traverses open Shadow DOM trees, preserves safe link URLs,
 * applies per-section quotas with unused-budget rollover, and prioritizes
 * error lines and tail lines when truncating logs.
 */
export function serializeCurrentPage(
  options: SerializeCurrentPageOptions = {},
): SerializedPageSnapshot {
  const doc =
    options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!doc || !doc.body) return {};

  const maxChars = Math.min(
    MAX_PAGE_SNAPSHOT_LENGTH,
    Math.max(1, options.maxChars ?? DEFAULT_PAGE_SNAPSHOT_MAX_CHARS),
  );

  const rawTitle = normalizeInline(doc.title ?? '');
  const title = rawTitle ? rawTitle.slice(0, MAX_PAGE_TITLE_LENGTH) : undefined;

  const captured = new Set<Element>();

  // 1. Open dialogs & drawers (modals, alertdialogs, MUI side drawers).
  const dialogEntries: string[] = [];
  for (const el of queryAllAcrossShadow(doc.body, DIALOG_SELECTOR)) {
    if (
      isNavigationDrawer(el) ||
      isExcludedByAncestor(el) ||
      isInsideCaptured(el, captured)
    ) {
      continue;
    }
    const text = visibleTextOf(el);
    if (text) {
      dialogEntries.push(text);
      captured.add(el);
    }
  }

  // 2. Visible alerts and error banners.
  const alertEntries: string[] = [];
  const rawAlerts: string[] = [];
  for (const el of queryAllAcrossShadow(doc.body, ALERT_SELECTOR)) {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) continue;
    const text = visibleTextOf(el);
    if (text) {
      const singleLine = text.replace(/\n+/g, ' ').trim();
      if (singleLine) {
        rawAlerts.push(singleLine);
        alertEntries.push(`- ${singleLine}`);
        captured.add(el);
      }
    }
  }

  // Sent in both modes: the backend may replace the snapshot with a page card,
  // which carries the alerts and the dialogs on their own.
  const dialogs = dedupeAndCap(
    dialogEntries,
    MAX_PAGE_DIALOGS,
    MAX_PAGE_DIALOG_LENGTH,
  );
  const alerts = dedupeAndCap(
    rawAlerts,
    MAX_PAGE_ALERTS,
    MAX_PAGE_ALERT_LENGTH,
  );
  const notices = {
    ...(alerts.length > 0 ? { alerts } : {}),
    ...(dialogs.length > 0 ? { dialogs } : {}),
  };

  if (options.mode === 'lightweight') {
    return { ...(title ? { title } : {}), ...notices };
  }

  // 3. Page headings outline (h1-h3).
  const headingEntries: string[] = [];
  for (const el of queryAllAcrossShadow(doc.body, HEADING_SELECTOR)) {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) continue;
    const text = normalizeInline(visibleTextOf(el));
    if (text) {
      headingEntries.push(`- ${el.tagName.toLowerCase()}: ${text}`);
      captured.add(el);
    }
  }

  // 4. Tables.
  const tableEntries: string[] = [];
  for (const el of queryAllAcrossShadow(doc.body, TABLE_SELECTOR)) {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) continue;
    const formatted = serializeTable(el);
    if (formatted) {
      tableEntries.push(formatted);
      captured.add(el);
    }
  }

  // 5. Code & log blocks (including Backstage LogViewer containers).
  const logEntries: string[] = [];
  for (const el of queryAllAcrossShadow(doc.body, LOG_SELECTOR)) {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) continue;
    const text = visibleTextOf(el);
    if (text) {
      logEntries.push(text);
      captured.add(el);
    }
  }

  // 6. Remaining main content (preferring <main> / [role="main"]).
  const mainMatches = queryAllAcrossShadow(doc.body, 'main, [role="main"]');
  const mainRoot = mainMatches[0] ?? doc.body;
  const contentEntries: string[] = [];
  if (mainRoot && !isExcludedByAncestor(mainRoot)) {
    const mainText = visibleTextOf(mainRoot, captured);
    if (mainText) {
      contentEntries.push(mainText);
    }
  }

  const rawSections: RawSection[] = [
    {
      heading: 'Open Dialogs',
      body: dialogEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.dialogs,
    },
    {
      heading: 'Alerts & Errors',
      body: alertEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.alerts,
    },
    {
      heading: 'Headings',
      body: headingEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.headings,
    },
    {
      heading: 'Tables',
      body: tableEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.tables,
    },
    {
      heading: 'Logs & Code',
      body: logEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.logs,
      isLog: true,
    },
    {
      heading: 'Content',
      body: contentEntries
        .map(e => e.trim())
        .filter(Boolean)
        .join('\n'),
      weight: SECTION_WEIGHTS.content,
    },
  ];

  const hasAnySection = rawSections.some(s => s.body.length > 0);
  if (!hasAnySection) {
    return title ? { title } : {};
  }

  const includeNote = maxChars >= VISIBLE_EXCERPT_NOTE.length + 40;
  const bodyBudget = includeNote
    ? maxChars - VISIBLE_EXCERPT_NOTE.length - 2
    : maxChars;
  const formattedSections = formatSectionsWithQuotas(rawSections, bodyBudget);
  const parts = includeNote
    ? [VISIBLE_EXCERPT_NOTE, ...formattedSections]
    : formattedSections;
  const combined = parts.join('\n\n').trim();
  const snapshot = combined ? clampText(combined, maxChars) : undefined;

  return {
    ...(title ? { title } : {}),
    ...(snapshot ? { snapshot } : {}),
    ...notices,
  };
}
