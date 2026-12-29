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
  isRecord,
  type PageContext,
  type ToolResultBody,
  type ToolResultStatus,
} from '../item';
import { READ_CURRENT_PAGE_TOOL_ID } from '../tool';
import {
  DENIED_BY_USER_MESSAGE,
  RESULT_LOST_MESSAGE,
  SHORTENED_OUTPUT,
} from './notices';
import { pageText, untrustedPageLines } from './pageContext';
import type { PromptOverrides } from './types';

type ModelResultStatus = ToolResultStatus | 'not_run';

/**
 * The content of the `tool` message of one call: its result, or why it has
 * none.
 */
export function toolContent(
  toolId: string,
  result: ToolResultBody | undefined,
  denied: boolean,
  started: boolean,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): string {
  if (result) {
    const output =
      toolId === READ_CURRENT_PAGE_TOOL_ID && result.status === 'ok'
        ? currentPageOutput(result.output, prompts, boundaryNonce)
        : result.output;
    return render(result.status, {
      output,
      truncated: result.truncated,
      message: result.message,
    });
  }
  if (denied) {
    return render('denied', { message: DENIED_BY_USER_MESSAGE });
  }
  if (started) {
    return render('unknown', { message: RESULT_LOST_MESSAGE });
  }
  return render('not_run', {
    message: 'The call did not run: the run ended before it could.',
  });
}

/** The content of a `tool` message, with one line in place of its output. */
export function oneLine(content: string): string {
  const { status } = JSON.parse(content) as { status: string };
  return render(status as ModelResultStatus, { message: SHORTENED_OUTPUT });
}

/**
 * The output of `read_current_page` as the model reads it: the page like the
 * page of a message, the note that there is no page as it is, and anything
 * else inside the boundary tags. A hook or the host may have cut the output,
 * so that it no longer has the shape of a page.
 */
function currentPageOutput(
  output: unknown,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): unknown {
  if (isCapturedPage(output)) {
    return pageText(output.page, prompts, boundaryNonce, {
      includeSnapshot: true,
    });
  }
  if (isUnavailablePage(output)) return output;
  if (output === undefined) return undefined;
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  if (text === undefined) return undefined;
  return untrustedPageLines(
    'current_page_snapshot',
    text,
    prompts,
    boundaryNonce,
  ).join('\n');
}

function isCapturedPage(
  output: unknown,
): output is { captured: true; page: PageContext } {
  return (
    isRecord(output) &&
    output.captured === true &&
    isRecord(output.page) &&
    typeof output.page.path === 'string'
  );
}

function isUnavailablePage(output: unknown): boolean {
  return (
    isRecord(output) &&
    output.captured === false &&
    typeof output.message === 'string'
  );
}

function render(
  status: ModelResultStatus,
  fields: { output?: unknown; truncated?: boolean; message?: string },
): string {
  return JSON.stringify({ status, ...fields });
}
