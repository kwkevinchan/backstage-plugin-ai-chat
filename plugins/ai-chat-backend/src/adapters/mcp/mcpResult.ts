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

import type { JsonValue, ToolOutput } from '@kwkevinchan/ai-chat-harness';
import { toolError } from '../tools/toolGuard';

/** Most characters of one result that are read from a server before it is cut. */
export const MAX_RESULT_CHARS = 1_000_000;

type ContentPart = {
  type?: string;
  text?: string;
  resource?: { text?: string };
};

/** The output of a tool call, from what the server answered. */
export function outputFromCall(result: unknown): ToolOutput {
  if (typeof result !== 'object' || result === null || !('content' in result)) {
    return toolError('The tool reported an error.');
  }
  const body = result as {
    content?: ContentPart[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const capped = capResult(contentToOutput(body));
  const output = capped.output;
  if (body.isError) {
    return output === undefined
      ? toolError('The tool reported an error.')
      : {
          status: 'error',
          output,
          message: 'The tool reported an error.',
        };
  }
  if (output === undefined) return { status: 'ok' };
  return capped.truncated
    ? {
        status: 'ok',
        output,
        truncated: true,
        message: `The result was cut at ${MAX_RESULT_CHARS} characters.`,
      }
    : { status: 'ok', output };
}

/**
 * A result longer than {@link MAX_RESULT_CHARS} characters becomes the first
 * part of its text, so the layers after it do not copy and measure a result
 * of any size.
 */
function capResult(output: JsonValue | undefined): {
  output: JsonValue | undefined;
  truncated: boolean;
} {
  if (output === undefined) return { output, truncated: false };
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  if (text === undefined || text.length <= MAX_RESULT_CHARS) {
    return { output, truncated: false };
  }
  return {
    output: {
      text: text.slice(0, MAX_RESULT_CHARS),
      originalLength: text.length,
    },
    truncated: true,
  };
}

function contentToOutput(body: {
  content?: ContentPart[];
  structuredContent?: Record<string, unknown>;
}): JsonValue | undefined {
  if (body.structuredContent && typeof body.structuredContent === 'object') {
    return body.structuredContent as JsonValue;
  }
  const texts: string[] = [];
  let omitted = false;
  for (const part of body.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') {
      texts.push(part.text);
    } else if (
      part.type === 'resource' &&
      typeof part.resource?.text === 'string'
    ) {
      texts.push(part.resource.text);
    } else {
      omitted = true;
    }
  }
  if (texts.length === 0 && !omitted) return undefined;
  if (texts.length === 1 && !omitted) return texts[0];
  return omitted ? { text: texts.join('\n'), omitted: true } : texts.join('\n');
}
