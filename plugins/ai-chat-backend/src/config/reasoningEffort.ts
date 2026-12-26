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
import type { ReasoningEffort } from '@kwkevinchan/ai-chat-harness';

const REASONING_EFFORTS: readonly ReasoningEffort[] = ['low', 'medium', 'high'];

/** Reads an optional reasoning effort at `key` of `block`. */
export function readReasoningEffort(
  block: Config,
  key: string,
  path: string,
): ReasoningEffort | undefined {
  const value = block.getOptionalString(key);
  if (value === undefined) return undefined;
  const effort = REASONING_EFFORTS.find(known => known === value);
  if (!effort) {
    throw new InputError(
      `${path}.${key} must be one of ${REASONING_EFFORTS.join(
        ', ',
      )}, got ${value}`,
    );
  }
  return effort;
}
