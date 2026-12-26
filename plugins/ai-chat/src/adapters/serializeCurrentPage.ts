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
import { dedupeAndCap, formatPageSnapshot } from '../domain/pageSnapshotFormat';
import type { SerializedPageSnapshot } from '../domain/types';
import {
  isExcludedByAncestor,
  isInsideCaptured,
  normalizeInline,
  queryAllAcrossShadow,
  serializeTable,
  visibleTextOf,
} from './pageDom';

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

const DIALOG_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], .MuiDrawer-paper';
const ALERT_SELECTOR =
  '[role="alert"], [aria-live="assertive"], .MuiAlert-root';
const HEADING_SELECTOR = 'h1, h2, h3';
const TABLE_SELECTOR = 'table';
const LOG_SELECTOR =
  'pre, [role="log"], [data-testid="log-viewer"], [class*="LogViewer-root"], [class*="BackstageLogViewer"]';

function isNavigationDrawer(el: Element): boolean {
  return (
    el.matches('.MuiDrawer-paper') &&
    !el.matches('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') &&
    (el.getAttribute('role') === 'navigation' || el.closest('nav') !== null)
  );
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
  /** The texts of the visible elements that no earlier text has. */
  const collect = (
    selector: string,
    textOf: (el: Element) => string,
    skip: (el: Element) => boolean = () => false,
  ): string[] => {
    const texts: string[] = [];
    for (const el of queryAllAcrossShadow(doc.body, selector)) {
      if (
        skip(el) ||
        isExcludedByAncestor(el) ||
        isInsideCaptured(el, captured)
      ) {
        continue;
      }
      const text = textOf(el);
      if (text) {
        texts.push(text);
        captured.add(el);
      }
    }
    return texts;
  };

  // Open dialogs & drawers (modals, alertdialogs, MUI side drawers) first,
  // then visible alerts and error banners.
  const dialogTexts = collect(
    DIALOG_SELECTOR,
    visibleTextOf,
    isNavigationDrawer,
  );
  const alertTexts = collect(ALERT_SELECTOR, el =>
    visibleTextOf(el).replace(/\n+/g, ' ').trim(),
  );

  // Sent in both modes: the backend may replace the snapshot with a page card,
  // which carries the alerts and the dialogs on their own.
  const dialogs = dedupeAndCap(
    dialogTexts,
    MAX_PAGE_DIALOGS,
    MAX_PAGE_DIALOG_LENGTH,
  );
  const alerts = dedupeAndCap(
    alertTexts,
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

  const headings = collect(HEADING_SELECTOR, el => {
    const text = normalizeInline(visibleTextOf(el));
    return text && `- ${el.tagName.toLowerCase()}: ${text}`;
  });
  const tables = collect(TABLE_SELECTOR, serializeTable);
  // Code & log blocks, also the containers of the Backstage LogViewer.
  const logs = collect(LOG_SELECTOR, visibleTextOf);
  // The rest of the main content (preferring <main> / [role="main"]).
  const mainRoot =
    queryAllAcrossShadow(doc.body, 'main, [role="main"]')[0] ?? doc.body;
  const content = isExcludedByAncestor(mainRoot)
    ? ''
    : visibleTextOf(mainRoot, captured);

  const snapshot = formatPageSnapshot(
    {
      dialogs: dialogTexts,
      alerts: alertTexts.map(text => `- ${text}`),
      headings,
      tables,
      logs,
      content: [content],
    },
    maxChars,
  );
  return {
    ...(title ? { title } : {}),
    ...(snapshot ? { snapshot } : {}),
    ...notices,
  };
}
