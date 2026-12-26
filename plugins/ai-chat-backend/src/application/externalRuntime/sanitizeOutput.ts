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

import type { JsonObject, JsonValue } from '@kwkevinchan/ai-chat-harness';
import {
  redactFields,
  toolOutputLimits,
  type ToolOutputRule,
} from '../../domain';

const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 20_000;
export const REDACTION_FAILED_MESSAGE = 'The output could not be redacted.';

/** The rules of `aiChat.toolOutput`, which also apply to what an external runtime returns. */
export type ExternalOutputSettings = {
  rules: readonly ToolOutputRule[];
  maxChars: number;
};

/** `raw` as JSON, without the fields to hide and cut to the limit of the tool. */
export function sanitizeOutput(
  toolName: string,
  raw: unknown,
  settings: ExternalOutputSettings | undefined,
): {
  output?: JsonValue;
  truncated?: boolean;
  message?: string;
  failed?: boolean;
} {
  if (raw === undefined) return {};
  const json = toJsonValue(raw);
  const rules = settings?.rules ?? [];
  const maxChars = settings?.maxChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS;
  const limits = toolOutputLimits(toolName, rules, maxChars);

  let redacted: JsonValue;
  try {
    redacted = redactFields(json, limits.redact);
  } catch {
    return { failed: true, message: REDACTION_FAILED_MESSAGE };
  }

  const serialized =
    typeof redacted === 'string' ? redacted : JSON.stringify(redacted);
  if (serialized.length <= limits.maxChars) {
    return { output: redacted };
  }
  return {
    output: `${serialized.slice(0, limits.maxChars)}… [truncated]`,
    truncated: true,
    message: `Output was truncated to ${limits.maxChars} characters.`,
  };
}

/** `value` as a JSON object; anything else is an empty one. */
export function toJsonObject(value: unknown): JsonObject {
  const json = toJsonValue(value);
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    return json;
  }
  return {};
}

function toJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
  } catch {
    return String(value);
  }
}
