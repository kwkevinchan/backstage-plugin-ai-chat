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
import {
  readProviderAuthConfig,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { DEFAULT_MODEL_ID } from '../application';

/** The rule of the other ids of the plugin: agents, toolsets, skills. */
const MODEL_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;

/** The width of `model_call_windows.model_id`. */
const MAX_MODEL_ID_LENGTH = 64;

function isModelId(value: string): boolean {
  return MODEL_ID.test(value) && value.length <= MAX_MODEL_ID_LENGTH;
}

/** The named factory of the model or embedding server at `key`. */
export function readProvider(
  config: Config,
  key: string,
  fallback: string,
): string {
  const provider = config.getOptionalString(`${key}.provider`) ?? fallback;
  if (!isModelId(provider)) {
    throw new InputError(
      `aiChat.${key}.provider must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
    );
  }
  return provider;
}

/** The `auth` block of the server at `key`; not together with `apiKey`. */
export function readProviderAuth(
  config: Config,
  key: string,
  apiKey: string | undefined,
): ProviderAuthConfig | undefined {
  const block = config.getOptionalConfig(key);
  if (!block) return undefined;
  try {
    return readProviderAuthConfig(block, `aiChat.${key}`, apiKey);
  } catch (error) {
    throw new InputError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * The entries of `aiChat.<section>` by id. An id follows the rule of the
 * other ids; `default` is a duplicate of the single entry that
 * `defaultEntry` names.
 */
export function readNamedEntries<T>(
  config: Config,
  section: string,
  defaultEntry: string,
  read: (key: string) => T,
): Map<string, T> {
  const entries = new Map<string, T>();
  const block = config.getOptionalConfig(section);
  for (const id of block?.keys() ?? []) {
    const path = `aiChat.${section}.${id}`;
    if (!isModelId(id)) {
      throw new InputError(
        `${path}: the id must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
      );
    }
    if (id === DEFAULT_MODEL_ID) {
      throw new InputError(`${path}: ${defaultEntry}; use another id`);
    }
    entries.set(id, read(`${section}.${id}`));
  }
  return entries;
}
