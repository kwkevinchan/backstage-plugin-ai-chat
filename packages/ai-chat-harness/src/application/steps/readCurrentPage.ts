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

import type { Item, JsonObject, ToolDescriptor } from '../../domain';
import { READ_CURRENT_PAGE_TOOL_ID } from '../builtInToolIds';
import type { ToolOutput, ValidationResult } from '../ports/ToolGateway';

const READ_CURRENT_PAGE_SCHEMA_HASH = 'builtin:read_current_page:v1';
const MAX_REASON_LENGTH = 300;

/** Neutral message returned when the user approves while not on a target page (e.g. `/ai-chat`). */
export const READ_CURRENT_PAGE_UNAVAILABLE_MESSAGE =
  'Not currently on a target page; no new page content is available to read.';

/**
 * The `ToolDescriptor` of the built-in `read_current_page` tool.
 *
 * Marked `readOnly: false` so policy always resolves to `ask` (or `deny` when
 * disabled by operator policy) and never auto-runs without user approval.
 *
 * @public
 */
export function readCurrentPageDescriptor(): ToolDescriptor {
  return {
    id: READ_CURRENT_PAGE_TOOL_ID,
    title: 'Read current page',
    description:
      'Ask the user for permission to capture a fresh snapshot of the Backstage page they are currently viewing (including updated visible content, alerts, dialogs, or plugin hook data). Only call this when the page may have changed or you need visible page content that is not available from structured tools.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          maxLength: MAX_REASON_LENGTH,
          description:
            'Optional brief explanation shown on the approval card for why you need to read the current page.',
        },
      },
      additionalProperties: false,
    },
    schemaHash: READ_CURRENT_PAGE_SCHEMA_HASH,
    readOnly: false,
  };
}

/** Validates `{ reason?: string }` input for `read_current_page`. */
export function validateReadCurrentPageInput(
  input: JsonObject,
): ValidationResult {
  for (const [key, value] of Object.entries(input)) {
    if (key !== 'reason') {
      return {
        valid: false,
        message: `Unexpected property '${key}' in read_current_page input.`,
      };
    }
    if (typeof value !== 'string') {
      return {
        valid: false,
        message: `Property 'reason' in read_current_page input must be a string.`,
      };
    }
    if (value.includes('\u0000')) {
      return {
        valid: false,
        message: `Property 'reason' in read_current_page input must not contain a NUL character.`,
      };
    }
    if (value.length > MAX_REASON_LENGTH) {
      return {
        valid: false,
        message: `Property 'reason' in read_current_page input must be at most ${MAX_REASON_LENGTH} characters.`,
      };
    }
  }
  return { valid: true };
}

/** The output of a call that has no page to read. */
export const PAGE_UNAVAILABLE_OUTPUT: ToolOutput = {
  status: 'ok',
  output: { captured: false, message: READ_CURRENT_PAGE_UNAVAILABLE_MESSAGE },
};

/**
 * Executes an approved `read_current_page` call by reading the sanitized page
 * snapshot bound strictly to this `callId`'s `approval` item.
 */
export function executeReadCurrentPage(
  items: readonly Item[],
  callId: string,
): ToolOutput {
  const approval = items.find(
    item =>
      item.kind === 'approval' &&
      item.callId === callId &&
      item.decision === 'allow',
  );
  const page = approval?.kind === 'approval' ? approval.page : undefined;
  if (!page) return PAGE_UNAVAILABLE_OUTPUT;
  if (
    page.snapshot &&
    (page.alerts !== undefined || page.dialogs !== undefined)
  ) {
    const { alerts: _alerts, dialogs: _dialogs, ...compact } = page;
    return { status: 'ok', output: { captured: true, page: compact } };
  }
  return { status: 'ok', output: { captured: true, page } };
}
