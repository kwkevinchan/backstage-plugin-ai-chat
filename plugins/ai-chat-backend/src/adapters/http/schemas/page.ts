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
  isPagePath,
  MAX_PAGE_ACTIONS,
  MAX_PAGE_ALERT_LENGTH,
  MAX_PAGE_ALERTS,
  MAX_PAGE_DIALOG_LENGTH,
  MAX_PAGE_DIALOGS,
  MAX_PAGE_LABEL_LENGTH,
  MAX_PAGE_PARAM_KEY_LENGTH,
  MAX_PAGE_PARAM_VALUE_LENGTH,
  MAX_PAGE_PARAMS,
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { JsonValue } from '@kwkevinchan/ai-chat-harness';
import { z } from 'zod';
import { noNul, noNulString, entityRefField } from './fields';

const MAX_PAGE_DATA_DEPTH = 10;

const MAX_PAGE_DATA_SERIALIZED_LENGTH = MAX_PAGE_SNAPSHOT_LENGTH * 2;

function isValidPageDataNode(value: unknown, depth: number): boolean {
  if (depth > MAX_PAGE_DATA_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return noNul(value);
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.every(item => isValidPageDataNode(item, depth + 1));
  }
  return Object.entries(value).every(
    ([key, item]) => noNul(key) && isValidPageDataNode(item, depth + 1),
  );
}

function isValidPageData(value: unknown): value is JsonValue {
  if (!isValidPageDataNode(value, 0)) return false;
  try {
    return JSON.stringify(value).length <= MAX_PAGE_DATA_SERIALIZED_LENGTH;
  } catch {
    return false;
  }
}

/**
 * The page the client says the user is on. The model reads it, so it is not
 * free text: the path is a path (starts with `/`, no blank, no control
 * character) and the entity is an entity reference in the form of the catalog:
 * `[kind:][namespace/]name`, each part with the characters and the length that
 * Backstage allows.
 */
const pageParams = z
  .record(
    noNulString(MAX_PAGE_PARAM_KEY_LENGTH, { min: 1 }),
    noNulString(MAX_PAGE_PARAM_VALUE_LENGTH),
  )
  .refine(
    record => Object.keys(record).length <= MAX_PAGE_PARAMS,
    `must have at most ${MAX_PAGE_PARAMS} entries`,
  );

const pageData = z.custom<JsonValue>(
  isValidPageData,
  `must be valid JSON without NUL characters, nested at most ${MAX_PAGE_DATA_DEPTH} levels deep and at most ${MAX_PAGE_DATA_SERIALIZED_LENGTH} characters serialized`,
);

export const page = z.object({
  path: z
    .string()
    .min(1)
    .max(2000)
    .refine(
      isPagePath,
      'must be a path that starts with / and has no blank or control character',
    ),
  entityRef: entityRefField.optional(),
  title: noNulString(MAX_PAGE_TITLE_LENGTH).optional(),
  snapshot: noNulString(MAX_PAGE_SNAPSHOT_LENGTH).optional(),
  label: noNulString(MAX_PAGE_LABEL_LENGTH).optional(),
  params: pageParams.optional(),
  actions: z
    .array(noNulString(200, { min: 1 }))
    .max(MAX_PAGE_ACTIONS)
    .optional(),
  alerts: z
    .array(noNulString(MAX_PAGE_ALERT_LENGTH))
    .max(MAX_PAGE_ALERTS)
    .optional(),
  dialogs: z
    .array(noNulString(MAX_PAGE_DIALOG_LENGTH))
    .max(MAX_PAGE_DIALOGS)
    .optional(),
  data: pageData.optional(),
});
