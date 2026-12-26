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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { BUILT_IN_TOOL_IDS, type ToolOutputRule } from '../domain';
import { isPlainObject, positiveInt, rejectUnknownKeys } from './readers';

const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 20000;
/** A cut output keeps a wrapper of about 30 characters, so a smaller limit keeps no text. */
const MIN_MAX_TOOL_OUTPUT_CHARS = 100;
const MAX_REDACT_FIELD_LENGTH = 200;
const MAX_WRITES_PER_MINUTE = 10000;

export function readMaxToolOutputChars(config: Config): number {
  return positiveInt(
    config,
    'maxToolOutputChars',
    DEFAULT_MAX_TOOL_OUTPUT_CHARS,
    MIN_MAX_TOOL_OUTPUT_CHARS,
  );
}

/**
 * `aiChat.toolOutput`: action ID patterns to `{ maxOutputChars, redact }`
 * (T-09). A limit may only be lower than `maxToolOutputChars`.
 */
export function readToolOutput(
  value: unknown,
  maxToolOutputChars: number,
): ToolOutputRule[] {
  if (value === undefined) return [];
  if (!isPlainObject(value)) {
    throw new InputError(
      'aiChat.toolOutput must map action ID patterns to an object',
    );
  }
  return Object.entries(value).map(([pattern, entry]) => {
    const path = `aiChat.toolOutput.${pattern}`;
    if (pattern.trim() === '') {
      throw new InputError(
        'aiChat.toolOutput: an action ID pattern must not be empty',
      );
    }
    if (BUILT_IN_TOOL_IDS.includes(pattern)) {
      throw new InputError(
        `${path}: toolOutput applies to actions, not to the built-in tool ${pattern}`,
      );
    }
    if (!isPlainObject(entry)) {
      throw new InputError(`${path} must be an object`);
    }
    rejectUnknownKeys(entry, path, ['maxOutputChars', 'redact']);
    const max = entry.maxOutputChars;
    if (
      max !== undefined &&
      (typeof max !== 'number' ||
        !Number.isInteger(max) ||
        max < MIN_MAX_TOOL_OUTPUT_CHARS ||
        max > maxToolOutputChars)
    ) {
      throw new InputError(
        `${path}.maxOutputChars must be an integer from ${MIN_MAX_TOOL_OUTPUT_CHARS} to aiChat.maxToolOutputChars (${maxToolOutputChars}), got ${String(
          max,
        )}`,
      );
    }
    const redact = entry.redact ?? [];
    if (
      !Array.isArray(redact) ||
      redact.some(
        field =>
          typeof field !== 'string' ||
          field === '' ||
          field.length > MAX_REDACT_FIELD_LENGTH,
      )
    ) {
      throw new InputError(
        `${path}.redact must be a list of field names of 1 to ${MAX_REDACT_FIELD_LENGTH} characters`,
      );
    }
    return {
      pattern,
      ...(max !== undefined && { maxOutputChars: max }),
      redact: [...new Set(redact as string[])],
    };
  });
}

/** `aiChat.writesPerMinute` (T-10); `undefined` when it is not set. */
export function readWritesPerMinute(config: Config): number | undefined {
  if (!config.has('writesPerMinute')) return undefined;
  const value = config.get('writesPerMinute');
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_WRITES_PER_MINUTE
  ) {
    throw new InputError(
      `aiChat.writesPerMinute must be an integer from 1 to ${MAX_WRITES_PER_MINUTE}, got ${String(
        value,
      )}`,
    );
  }
  return value;
}
