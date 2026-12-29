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

import type {
  Item,
  JsonObject,
  PageContext,
  ToolDescriptor,
} from '../../domain';
import { inCausalOrder } from '../../domain/inputs';
import { READ_CURRENT_PAGE_TOOL_ID } from '../builtInToolIds';
import type { ToolOutput, ValidationResult } from '../ports/ToolGateway';

const READ_CURRENT_PAGE_SCHEMA_HASH = 'builtin:read_current_page:v1';
const MAX_REASON_LENGTH = 300;

/** Neutral message returned when there is no page to read (e.g. on `/ai-chat`). */
export const READ_CURRENT_PAGE_UNAVAILABLE_MESSAGE =
  'Not currently on a target page; no new page content is available to read.';

/**
 * The `ToolDescriptor` of the built-in `read_current_page` tool.
 *
 * Read-only, so it runs without approval unless the operator policy says `ask`
 * (a fresh capture after the user allows it) or `deny` (not offered).
 *
 * @public
 */
export function readCurrentPageDescriptor(): ToolDescriptor {
  return {
    id: READ_CURRENT_PAGE_TOOL_ID,
    title: 'Read current page',
    description:
      'Read the sanitized snapshot of the Backstage page the user was viewing when they sent their message (visible content, alerts, dialogs, and plugin hook data). Only call this when you need visible page content that structured tools do not cover.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          maxLength: MAX_REASON_LENGTH,
          description:
            'Optional brief explanation shown to the user for why you need to read the current page.',
        },
      },
      additionalProperties: false,
    },
    schemaHash: READ_CURRENT_PAGE_SCHEMA_HASH,
    readOnly: true,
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
 * Executes a `read_current_page` call. A page captured when the user approved
 * this `callId` (policy `ask`) wins. Without one, it reads the sanitized page
 * stored with the last message of the user that the model had read when it made
 * the call, so any replica and any later run gets the same page.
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
  const approved = approval?.kind === 'approval' ? approval.page : undefined;
  const page = approved ?? pageOfLastReadMessage(items, callId);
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

/**
 * The page of the last message of the user before the call in the order the
 * model reads the log, so an inserted message counts only once it was read.
 * A page with no `snapshot` and no `data` has nothing more to read.
 */
function pageOfLastReadMessage(
  items: readonly Item[],
  callId: string,
): PageContext | undefined {
  const ordered = inCausalOrder(items);
  const at = ordered.findIndex(
    item => item.kind === 'tool_call' && item.callId === callId,
  );
  for (let i = at - 1; i >= 0; i -= 1) {
    const item = ordered[i];
    if (item.kind !== 'user_message') continue;
    const page = item.page;
    return page && (page.snapshot || page.data !== undefined)
      ? page
      : undefined;
  }
  return undefined;
}
