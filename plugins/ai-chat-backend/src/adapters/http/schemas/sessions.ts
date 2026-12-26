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
  MAX_TITLE_LENGTH,
  type CreateChatSessionRequest,
  type UpdateChatSessionRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { normalizeEntityRef } from '../../../domain';
import { decodeSessionCursor } from '../listCursor';
import {
  noNulString,
  requestContract,
  id,
  reasoningEffort,
  entityRefField,
  entityRefWithKindField,
  pageLimit,
  cursorOf,
} from './fields';

const title = noNulString(MAX_TITLE_LENGTH, { min: 1, trim: true });

export const createSessionBody = requestContract<CreateChatSessionRequest>()(
  z.object({
    agentId: id.optional(),
    modelId: id.optional(),
    reasoningEffort: reasoningEffort.optional(),
    title: title.optional(),
    entityRef: entityRefField.optional(),
    enabledToolsets: z.array(id).max(100).optional(),
  }),
);

export const updateSessionBody = requestContract<UpdateChatSessionRequest>()(
  z.object({
    title: title.nullable().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    enabledToolsets: z.array(id).max(100).optional(),
    modelId: id.nullable().optional(),
    reasoningEffort: reasoningEffort.nullable().optional(),
    autoApproveTasks: z.boolean().optional(),
    autoApproveDelegation: z.boolean().optional(),
  }),
);

export const listQuery = z.object({
  includeArchived: z.enum(['true', 'false']).optional(),
  // The sessions bound to this entity (SE-06): the same form as a binding,
  // with a kind, normalized as the binding is stored.
  entityRef: entityRefWithKindField
    .transform(value => normalizeEntityRef(value)!)
    .optional(),
  limit: pageLimit.optional(),
  cursor: cursorOf(decodeSessionCursor),
  q: noNulString(MAX_TITLE_LENGTH, { trim: true }).optional(),
});
