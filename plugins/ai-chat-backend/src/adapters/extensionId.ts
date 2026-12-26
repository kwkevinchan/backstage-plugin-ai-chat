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

import { InputError } from '@backstage/errors';

/**
 * The same shape as a toolset id: a letter, then letters, digits, and `-` or
 * `_` between those parts. Agents, skills, models and context providers share
 * it (X-01).
 */
const EXTENSION_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;

/** `path` is where the id is written, so the error can name it. */
export function assertExtensionId(id: string, path: string): void {
  if (!EXTENSION_ID.test(id)) {
    throw new InputError(
      `${path}: the id must start with a letter and may only have letters, digits, - and _ between them`,
    );
  }
}
