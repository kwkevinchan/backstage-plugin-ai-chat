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
  isReferenceUrl,
  MAX_MESSAGE_LENGTH,
  MAX_REFERENCE_TEXT_LENGTH,
  MAX_REFERENCE_TITLE_LENGTH,
  MAX_REFERENCES_PER_MESSAGE,
  type PortalSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { id, noNulString, entityRefWithKindField } from './fields';
import { page } from './page';

/**
 * The images of a message, by attachment id. The number the administrator
 * allows is checked by the use case; this is the bound of the shape.
 */
export const attachmentIds = z
  .array(id)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, 'must not repeat an id');

/**
 * The text of a message. Empty text is allowed: a message with no text is
 * accepted when it has at least one image. Changing a queued message still
 * requires text (`nonEmptyMessageText` in `queue.ts`).
 */
const messageText = noNulString(MAX_MESSAGE_LENGTH, { trim: true });

/**
 * The references of a message (B-04). The model reads them, so the link of a
 * text snippet is an `http:` or `https:` URL or a path, and the entity is a
 * ref the catalog can read. The number the administrator allows is checked
 * by the use case; this is the most it may be.
 */
export const references = z
  .array(
    z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('entity'),
        entityRef: entityRefWithKindField,
      }),
      z.object({
        kind: z.literal('text'),
        text: noNulString(MAX_REFERENCE_TEXT_LENGTH, { min: 1 }),
        title: noNulString(MAX_REFERENCE_TITLE_LENGTH, { min: 1 }).optional(),
        url: z
          .string()
          .refine(
            isReferenceUrl,
            'must be an http or https URL, or a path that starts with /',
          )
          .optional(),
      }),
    ]),
  )
  .max(MAX_REFERENCES_PER_MESSAGE);

/**
 * A message to send, insert or queue. Text, or at least one image: a message
 * with neither is refused.
 */
export const messageBodyShape = {
  text: messageText,
  attachmentIds: attachmentIds.optional(),
  page: page.optional(),
  references: references.optional(),
};

export const hasTextOrImage = (body: {
  text: string;
  attachmentIds?: string[];
}) => body.text.length > 0 || (body.attachmentIds?.length ?? 0) > 0;

/**
 * What the client says the portal has. Any value is taken: what is not valid
 * is left out later (`sanitizePortalSummary`), and the message goes on.
 */
export const portal = z.custom<PortalSummary>().optional();
