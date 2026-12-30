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
  AppendDelegationMessageRequest,
  ApproveDelegationStepRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { noNulString, requestContract, id } from './fields';

export const authorizeDelegationDraftBody = z.object({
  redirectAfter: noNulString(512, { min: 1 }).optional(),
});

export const approveDelegationStepBody =
  requestContract<ApproveDelegationStepRequest>()(
    z.object({
      stepId: id,
      decision: z.enum(['approve', 'reject']),
      reason: noNulString(1000, { trim: true }).optional(),
      inputHash: noNulString(128, { min: 1 }).optional(),
    }),
  );

export const appendDelegationMessageBody =
  requestContract<AppendDelegationMessageRequest>()(
    z.object({
      message: noNulString(4000, { min: 1, trim: true }),
    }),
  );

export const stopDelegationBody = z.object({
  reason: noNulString(1000, { trim: true }).optional(),
});
