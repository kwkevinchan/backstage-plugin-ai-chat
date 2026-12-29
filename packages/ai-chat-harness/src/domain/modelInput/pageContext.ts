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

import type { JsonValue, PageContext } from '../item';
import { READ_CURRENT_PAGE_TOOL_ID } from '../tool';
import {
  noticeOf,
  PAGE_CARD_GUIDANCE,
  PAGE_SNAPSHOT_NOTICE,
  PAGE_SNAPSHOT_ON_DEMAND_HINT,
} from './notices';
import { compareStrings } from './tools';
import type { ModelMessage, PromptOverrides } from './types';

/** The page of a user message, kept to attach it again after a cut. */
export type SegmentPage = {
  /** Two pages with the same key read the same. */
  key: string;
  line: string;
  hasReferences: boolean;
  /** Whether the message already starts with the page. */
  attached: boolean;
};

type WithPage = { page?: SegmentPage; messages: ModelMessage[] };

/** Whether a model call offers `read_current_page`. */
export function offersReadCurrentPage(
  tools: readonly { id: string }[],
): boolean {
  return tools.some(tool => tool.id === READ_CURRENT_PAGE_TOOL_ID);
}

/**
 * The page of a message for its segment. It is attached only when it is not
 * the page before it (`lastPageKey`).
 */
export function segmentPageOf(
  page: PageContext,
  lastPageKey: string | undefined,
  hasReferences: boolean,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
  canReadCurrentPage?: boolean,
): SegmentPage {
  const key = pageDedupKey(page);
  return {
    key,
    line: pageText(page, prompts, boundaryNonce, { canReadCurrentPage }),
    hasReferences,
    attached: key !== lastPageKey,
  };
}

/**
 * Prepends the segment's page header onto its user message when it was
 * deduplicated earlier and the preceding segment that carried that page has
 * since been omitted from the context window.
 */
export function attachPage(segment: WithPage): boolean {
  const page = segment.page;
  if (!page || page.attached) return false;
  const [message] = segment.messages;
  if (message?.role !== 'user') return false;
  const separator = page.hasReferences ? '\n' : '\n\n';
  segment.messages = [
    { ...message, content: `${page.line}${separator}${message.content}` },
  ];
  page.attached = true;
  return true;
}

/**
 * Ensures that within a sequence of retained segments (after budget
 * omissions), the first user message of each consecutive run on the same page
 * path carries its page context.
 */
export function ensureLeadingPage(segments: readonly WithPage[]): void {
  let lastPageKey: string | undefined;
  for (const segment of segments) {
    if (!segment.page) continue;
    if (segment.page.key !== lastPageKey) {
      attachPage(segment);
      lastPageKey = segment.page.key;
    }
  }
}

/** Deduplication key for a page context within the live model-input window. */
function pageDedupKey(page: PageContext): string {
  const entries = sortedParamEntries(page.params);
  const parts: string[] = [];
  if (entries.length > 0) parts.push(`p=${JSON.stringify(entries)}`);
  if (page.entityRef !== undefined) {
    parts.push(`e=${JSON.stringify(page.entityRef)}`);
  }
  if (page.label !== undefined && page.label.length > 0) {
    parts.push(`l=${JSON.stringify(page.label)}`);
  }
  if (page.actions !== undefined && page.actions.length > 0) {
    parts.push(`a=${JSON.stringify(page.actions)}`);
  }
  if (page.data !== undefined) {
    parts.push(`d=${canonicalJson(page.data)}`);
  }
  if (parts.length === 0) return page.path;
  return `${page.path}?${parts.join('&')}`;
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const pairs = keys.map(
    key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`,
  );
  return `{${pairs.join(',')}}`;
}

function sortedParamEntries(
  params: Readonly<Record<string, string>> | undefined,
): [string, string][] {
  return Object.entries(params ?? {}).sort(([a], [b]) => compareStrings(a, b));
}

/**
 * Where the user is, and what the page shows, as the model reads it. The
 * snapshot is left out unless `includeSnapshot` is set (the result of
 * `read_current_page`): a message carries the page card only. It says to call
 * `read_current_page` for the rest only when `canReadCurrentPage` is set.
 */
export function pageText(
  page: PageContext,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
  options: {
    includeSnapshot?: boolean;
    canReadCurrentPage?: boolean;
  } = {},
): string {
  const path = JSON.stringify(page.path);
  const where = page.entityRef
    ? `the page of ${JSON.stringify(page.entityRef)} (${path})`
    : `the page ${path}`;
  const lines = [`The user is on ${where}.`];
  if (page.title !== undefined && page.title.length > 0) {
    lines.push(`Page title: ${JSON.stringify(page.title)}`);
  }

  if (page.snapshot && options.includeSnapshot) {
    const snapshot = [
      ...labelAndParamLines(page),
      page.snapshot,
      ...dataLines(page),
    ].join('\n');
    lines.push(
      ...untrustedPageLines(
        'current_page_snapshot',
        snapshot,
        prompts,
        boundaryNonce,
      ),
    );
    return lines.join('\n');
  }

  const cardLines = [
    ...labelAndParamLines(page),
    ...listLines('Visible alerts/errors:', page.alerts),
    ...listLines('Visible open dialogs:', page.dialogs),
    ...dataLines(page),
  ];
  if (cardLines.length > 0) {
    lines.push(
      ...untrustedPageLines(
        'current_page_card',
        cardLines.join('\n'),
        prompts,
        boundaryNonce,
      ),
    );
  }
  if (page.actions && page.actions.length > 0) {
    lines.push(`Available tools for this page: ${page.actions.join(', ')}`);
    lines.push(PAGE_CARD_GUIDANCE);
  }
  if (page.snapshot && options.canReadCurrentPage) {
    lines.push(PAGE_SNAPSHOT_ON_DEMAND_HINT);
  }
  return lines.join('\n');
}

function labelAndParamLines(page: PageContext): string[] {
  const params = sortedParamEntries(page.params);
  return [
    ...(page.label !== undefined && page.label.length > 0
      ? [`Label: ${JSON.stringify(page.label)}`]
      : []),
    ...(params.length > 0
      ? [`Parameters: ${JSON.stringify(Object.fromEntries(params))}`]
      : []),
  ];
}

function listLines(
  heading: string,
  entries: readonly string[] | undefined,
): string[] {
  return entries && entries.length > 0
    ? [heading, ...entries.map(entry => `- ${entry}`)]
    : [];
}

function dataLines(page: PageContext): string[] {
  if (page.data === undefined) return [];
  const data =
    typeof page.data === 'string'
      ? page.data
      : JSON.stringify(page.data, null, 2);
  return [`Page data:\n${data}`];
}

/**
 * Text from a page as untrusted data: the notice, then the text between
 * boundary tags. The same tags inside the text are made harmless.
 */
export function untrustedPageLines(
  tag: 'current_page_snapshot' | 'current_page_card',
  text: string,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): string[] {
  const notice = noticeOf(prompts?.pageNotice, PAGE_SNAPSHOT_NOTICE);
  return [
    ...(notice !== undefined ? [notice] : []),
    boundaryOpenTag(tag, boundaryNonce),
    neutralizeSnapshotTags(text),
    boundaryCloseTag(tag, boundaryNonce),
  ];
}

const PAGE_BOUNDARY_TAG = /<\/?current_page_(?:snapshot|card|data)\b[^>]*>/gi;

function neutralizeSnapshotTags(text: string): string {
  return text.replace(PAGE_BOUNDARY_TAG, match => match.replace(/</g, '< '));
}

function boundaryOpenTag(name: string, nonce?: string): string {
  return nonce && nonce.length > 0 ? `<${name} nonce="${nonce}">` : `<${name}>`;
}

function boundaryCloseTag(name: string, nonce?: string): string {
  return nonce && nonce.length > 0
    ? `</${name} nonce="${nonce}">`
    : `</${name}>`;
}
