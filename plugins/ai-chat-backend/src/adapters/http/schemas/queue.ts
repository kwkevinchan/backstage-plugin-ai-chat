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
  MAX_MESSAGE_LENGTH,
  type InsertQueuedMessageRequest,
  type QueueChatMessageRequest,
  type ReorderQueueRequest,
  type UpdateQueuedMessageRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { noNulString, requestContract, id } from './fields';
import {
  messageBodyShape,
  hasTextOrImage,
  attachmentIds,
  references,
} from './message';
import { page } from './page';

const nonEmptyMessageText = noNulString(MAX_MESSAGE_LENGTH, {
  min: 1,
  trim: true,
});

const messageBody = z.object(messageBodyShape).refine(hasTextOrImage, {
  message: 'must have text or at least one image',
  path: ['text'],
});

export const queueMessageBody =
  requestContract<QueueChatMessageRequest>()(messageBody);

export const updateQueuedMessageBody =
  requestContract<UpdateQueuedMessageRequest>()(
    z
      .object({
        text: nonEmptyMessageText.optional(),
        attachmentIds: attachmentIds.optional(),
        page: page.nullable().optional(),
        references: references.optional(),
      })
      .refine(
        body =>
          body.text !== undefined ||
          body.page !== undefined ||
          body.attachmentIds !== undefined ||
          body.references !== undefined,
        'must change the text, the images, the page or the references',
      ),
  );

export const reorderQueueBody = requestContract<ReorderQueueRequest>()(
  z.object({
    ids: z.array(id).max(100),
  }),
);

export const insertQueuedMessageBody =
  requestContract<InsertQueuedMessageRequest>()(
    z.object({
      runId: id,
    }),
  );
