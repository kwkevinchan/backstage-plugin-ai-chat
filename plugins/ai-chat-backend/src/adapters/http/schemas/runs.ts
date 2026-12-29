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

import type {
  DecideToolCallRequest,
  InsertChatMessageRequest,
  ResumeChatRunRequest,
  SendChatMessageRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { requestContract, id, noNulString, reasoningEffort } from './fields';
import { messageBodyShape, portal, hasTextOrImage } from './message';
import { page } from './page';

export const sendMessageBody = requestContract<SendChatMessageRequest>()(
  z
    .object({
      ...messageBodyShape,
      portal,
      modelId: id.optional(),
      reasoningEffort: reasoningEffort.optional(),
      // Any language: the app may offer more than the backend has texts for.
      language: noNulString(64).optional(),
    })
    .refine(hasTextOrImage, {
      message: 'must have text or at least one image',
      path: ['text'],
    }),
);

export const insertMessageBody = requestContract<InsertChatMessageRequest>()(
  z
    // `portal` is taken and not used: an inserted message starts no run, and
    // the run that is running keeps what it started with.
    .object({ ...messageBodyShape, portal })
    .refine(hasTextOrImage, {
      message: 'must have text or at least one image',
      path: ['text'],
    }),
);

export const decisionBody = requestContract<DecideToolCallRequest>()(
  z.object({
    approved: z.boolean(),
    page: page.optional(),
  }),
);

export const resumeBody = requestContract<ResumeChatRunRequest>()(
  z.object({ page: page.optional() }),
);
