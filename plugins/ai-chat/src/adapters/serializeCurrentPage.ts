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
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

export interface SerializedPageSnapshot {
  title?: string;
  snapshot?: string;
}

export interface SerializeCurrentPageOptions {
  /** Maximum characters for `snapshot` (clamped to `MAX_PAGE_SNAPSHOT_LENGTH`). */
  maxChars?: number;
  /** Document to inspect; defaults to global `document`. */
  doc?: Document;
}

const TRUNCATED_SUFFIX = '\n[truncated]';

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

const SKIP_SELECTOR =
  '[data-ai-chat-root], [data-ai-chat-ignore], [aria-hidden="true"], [hidden], script, style, noscript, svg, template, iframe, canvas';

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

function isExcludedByAncestor(el: Element): boolean {
  if (el.closest(SKIP_SELECTOR)) return true;
  let current: Element | null = el;
  while (current) {
    if (isHiddenElement(current)) return true;
    current = current.parentElement;
  }
  return false;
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

/** Collects visible text from an element subtree while skipping excluded nodes and password inputs. */
function visibleTextOf(
  root: Element,
  skipRoots?: ReadonlySet<Element>,
): string {
  const parts: string[] = [];

  const walk = (node: Node) => {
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
    for (let child = el.firstChild; child; child = child.nextSibling) {
      walk(child);
    }
    if (isBlock) parts.push('\n');
  };

  walk(root);
  return normalizeBlock(parts.join(' ').replace(/ *\n */g, '\n'));
}

function serializeTable(table: Element): string {
  const rows: string[] = [];
  const trList = table.querySelectorAll('tr');
  trList.forEach(tr => {
    if (isExcludedByAncestor(tr)) return;
    const cells: string[] = [];
    tr.querySelectorAll('th, td').forEach(cell => {
      if (isHiddenElement(cell)) return;
      const text = normalizeInline(visibleTextOf(cell));
      if (text) cells.push(text);
    });
    if (cells.length > 0) {
      rows.push(`| ${cells.join(' | ')} |`);
    }
  });
  return rows.join('\n');
}

function isInsideCaptured(
  el: Element,
  captured: ReadonlySet<Element>,
): boolean {
  let current: Element | null = el;
  while (current) {
    if (captured.has(current)) return true;
    current = current.parentElement;
  }
  return false;
}

function clampSnapshot(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= TRUNCATED_SUFFIX.length) {
    return text.slice(0, maxChars);
  }
  return `${text
    .slice(0, maxChars - TRUNCATED_SUFFIX.length)
    .trimEnd()}${TRUNCATED_SUFFIX}`;
}

/**
 * Extracts a structured visible text outline from the current Backstage page
 * at send/insert/queue time. Strictly excludes AI Chat's own containers
 * (`[data-ai-chat-root]`), `[data-ai-chat-ignore]`, password inputs, hidden
 * and `aria-hidden="true"` nodes, and non-content elements (`script`, `style`,
 * `svg`, etc.).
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
  const sections: string[] = [];

  const addSection = (heading: string, entries: string[]) => {
    const clean = entries.map(e => e.trim()).filter(Boolean);
    if (clean.length === 0) return;
    sections.push(`## ${heading}\n${clean.join('\n')}`);
  };

  // 1. Open dialogs (e.g., error details, confirmation/info modals).
  const dialogEntries: string[] = [];
  doc.querySelectorAll('[role="dialog"], dialog[open]').forEach(el => {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) return;
    const text = visibleTextOf(el);
    if (text) {
      dialogEntries.push(text);
      captured.add(el);
    }
  });
  addSection('Open Dialogs', dialogEntries);

  // 2. Visible alerts and error banners.
  const alertEntries: string[] = [];
  doc
    .querySelectorAll('[role="alert"], [aria-live="assertive"], .MuiAlert-root')
    .forEach(el => {
      if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) return;
      const text = visibleTextOf(el);
      if (text) {
        alertEntries.push(`- ${text.replace(/\n+/g, ' ')}`);
        captured.add(el);
      }
    });
  addSection('Alerts & Errors', alertEntries);

  // 3. Page headings outline (h1-h3).
  const headingEntries: string[] = [];
  doc.querySelectorAll('h1, h2, h3').forEach(el => {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) return;
    const text = normalizeInline(visibleTextOf(el));
    if (text) {
      headingEntries.push(`- ${el.tagName.toLowerCase()}: ${text}`);
      captured.add(el);
    }
  });
  addSection('Headings', headingEntries);

  // 4. Tables.
  const tableEntries: string[] = [];
  doc.querySelectorAll('table').forEach(el => {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) return;
    const formatted = serializeTable(el);
    if (formatted) {
      tableEntries.push(formatted);
      captured.add(el);
    }
  });
  addSection('Tables', tableEntries);

  // 5. Code & log blocks.
  const logEntries: string[] = [];
  doc.querySelectorAll('pre, [role="log"]').forEach(el => {
    if (isExcludedByAncestor(el) || isInsideCaptured(el, captured)) return;
    const text = visibleTextOf(el);
    if (text) {
      logEntries.push(text);
      captured.add(el);
    }
  });
  addSection('Logs & Code', logEntries);

  // 6. Remaining main content (preferring <main> / [role="main"]).
  const mainRoot = doc.querySelector('main, [role="main"]') ?? doc.body;
  if (mainRoot && !isExcludedByAncestor(mainRoot)) {
    const mainText = visibleTextOf(mainRoot, captured);
    if (mainText) {
      addSection('Content', [mainText]);
    }
  }

  const combined = sections.join('\n\n').trim();
  const snapshot = combined ? clampSnapshot(combined, maxChars) : undefined;

  return {
    ...(title ? { title } : {}),
    ...(snapshot ? { snapshot } : {}),
  };
}
