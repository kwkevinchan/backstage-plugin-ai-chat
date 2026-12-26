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
import type { PromptOverrides } from '@kwkevinchan/ai-chat-harness';
import { trimmedText } from './readers';

const MAX_PROMPT_OVERRIDE_LENGTH = 4000;
const PROMPT_NOTICE_KEYS = [
  'summaryNotice',
  'referencesNotice',
  'pageNotice',
  'toolResultNotice',
  'contextProvidersNotice',
  'skillToolNotice',
  'toolDirectoryNotice',
] as const satisfies readonly (keyof PromptOverrides)[];

/** Lists the `prompts.<key>` names explicitly disabled with `false`. */
export function disabledPromptNotices(
  prompts: PromptOverrides | undefined,
): string[] {
  if (!prompts) return [];
  const disabled: string[] = [];
  for (const key of PROMPT_NOTICE_KEYS) {
    if (prompts[key] === false) {
      disabled.push(`prompts.${key}`);
    }
  }
  return disabled;
}

/** The overrides of the harness prompts; `undefined` when there is none. */
export function readPrompts(config: Config): PromptOverrides | undefined {
  const section = config.getOptionalConfig('prompts');
  if (!section) return undefined;
  const out: PromptOverrides = {};
  let hasAny = false;
  const summary = readPrompt(section, 'summary');
  if (summary !== undefined) {
    out.summary = summary;
    hasAny = true;
  }
  const toolDirectoryUsage = readPrompt(section, 'toolDirectoryUsage');
  if (toolDirectoryUsage !== undefined) {
    out.toolDirectoryUsage = toolDirectoryUsage;
    hasAny = true;
  }
  for (const key of PROMPT_NOTICE_KEYS) {
    const notice = readPromptNotice(section, key);
    if (notice === undefined) continue;
    out[key] = notice;
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

/** One full prompt of `aiChat.prompts`. */
export function readPrompt(section: Config, key: string): string | undefined {
  const raw = section.getOptionalString(key);
  if (raw === undefined) return undefined;
  return trimmedText(raw, `aiChat.prompts.${key}`, MAX_PROMPT_OVERRIDE_LENGTH);
}

function readPromptNotice(
  section: Config,
  key: string,
): string | false | undefined {
  const raw = section.getOptional(key);
  if (raw === undefined || raw === true) return undefined;
  if (raw === false) return false;
  if (typeof raw !== 'string') {
    throw new InputError(`aiChat.prompts.${key} must be a string or boolean`);
  }
  const trimmed = raw.trim();
  if (/^(?:true|false)$/i.test(trimmed)) {
    throw new InputError(
      `aiChat.prompts.${key} must be a boolean (${trimmed.toLowerCase()}), not the string "${trimmed}"`,
    );
  }
  return trimmedText(raw, `aiChat.prompts.${key}`, MAX_PROMPT_OVERRIDE_LENGTH);
}
