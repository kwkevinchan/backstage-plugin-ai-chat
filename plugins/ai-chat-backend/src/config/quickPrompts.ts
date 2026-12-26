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
  MAX_MESSAGE_LENGTH,
  type ChatQuickPrompt,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { trimmedText } from './readers';

const MAX_QUICK_PROMPTS = 50;
const MAX_QUICK_PROMPT_TITLE_LENGTH = 200;
const MAX_QUICK_PROMPT_DESCRIPTION_LENGTH = 500;
const MAX_QUICK_PROMPT_CATEGORY_LENGTH = 100;

/** `aiChat.quickPrompts`: starter prompt cards shown on the empty chat screen. */
export function readQuickPrompts(config: Config): ChatQuickPrompt[] {
  if (!config.has('quickPrompts')) return [];
  const entries = config.getConfigArray('quickPrompts');
  if (entries.length > MAX_QUICK_PROMPTS) {
    throw new InputError(
      `aiChat.quickPrompts must have at most ${MAX_QUICK_PROMPTS} entries, got ${entries.length}`,
    );
  }
  return entries.map((entry, index) => {
    const title = readQuickPromptText(
      entry,
      'title',
      index,
      MAX_QUICK_PROMPT_TITLE_LENGTH,
    );
    const description = readQuickPromptText(
      entry,
      'description',
      index,
      MAX_QUICK_PROMPT_DESCRIPTION_LENGTH,
    );
    const prompt = readQuickPromptText(
      entry,
      'prompt',
      index,
      MAX_MESSAGE_LENGTH,
    );
    const rawCategory = entry.getOptionalString('category');
    let category: string | undefined;
    if (rawCategory !== undefined) {
      if (rawCategory.includes('\u0000')) {
        throw new InputError(
          `aiChat.quickPrompts[${index}].category must not contain NUL characters`,
        );
      }
      const trimmed = rawCategory.trim();
      if (trimmed.length > MAX_QUICK_PROMPT_CATEGORY_LENGTH) {
        throw new InputError(
          `aiChat.quickPrompts[${index}].category must be at most ${MAX_QUICK_PROMPT_CATEGORY_LENGTH} characters, got ${trimmed.length}`,
        );
      }
      if (trimmed) category = trimmed;
    }
    return {
      title,
      description,
      prompt,
      ...(category !== undefined ? { category } : {}),
    };
  });
}

function readQuickPromptText(
  entry: Config,
  field: 'title' | 'description' | 'prompt',
  index: number,
  maxLength: number,
): string {
  const path = `aiChat.quickPrompts[${index}].${field}`;
  const raw = entry.getOptionalString(field);
  if (raw === undefined) {
    throw new InputError(`${path} must be a non-empty string`);
  }
  return trimmedText(raw, path, maxLength);
}
