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
  CreateChatShareRequest,
  UpdateChatShareRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import {
  noNul,
  NUL_MESSAGE,
  requestContract,
  noNulString,
  MAX_AFTER_SEQ,
} from './fields';

/** The life of a live share; the use case checks the maximum of the administrator. */
const shareHours = z.number().int().min(1).max(100000);

/** The longest `q` of `GET /share-recipients`, before trimming. */
export const MAX_SHARE_RECIPIENT_QUERY_LENGTH = 200;

/** The query of `GET /share-recipients`. Length is checked before trimming. */
export const shareRecipientsQuery = z.object({
  q: z
    .string()
    .max(MAX_SHARE_RECIPIENT_QUERY_LENGTH)
    .refine(noNul, NUL_MESSAGE)
    .optional(),
});

export const createShareBody = requestContract<CreateChatShareRequest>()(
  z
    .object({
      audience: z.enum(['subject', 'signed-in']).optional(),
      subjectRef: noNulString(255, { min: 1, trim: true }).optional(),
      viaRef: noNulString(255, { min: 1, trim: true }).optional(),
      mode: z.enum(['snapshot', 'live']).optional(),
      includeToolOutputs: z.boolean().optional(),
      includeLaterToolOutputs: z.boolean().optional(),
      hours: shareHours.optional(),
    })
    .superRefine((body, ctx) => {
      const audience = body.audience ?? 'subject';
      if (audience === 'signed-in') {
        if (body.subjectRef !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'subjectRef is not allowed when audience is signed-in',
            path: ['subjectRef'],
          });
        }
        if (body.viaRef !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'viaRef is not allowed when audience is signed-in',
            path: ['viaRef'],
          });
        }
        return;
      }
      if (body.subjectRef === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'subjectRef is required when audience is subject',
          path: ['subjectRef'],
        });
      }
    }),
);

export const updateShareBody = requestContract<UpdateChatShareRequest>()(
  z
    .object({
      refresh: z.literal(true).optional(),
      includeToolOutputs: z.boolean().optional(),
      includeLaterToolOutputs: z.boolean().optional(),
      hours: shareHours.optional(),
    })
    .refine(body => Object.values(body).some(value => value !== undefined), {
      message: 'must change at least one field',
    }),
);

export const forkSessionBody = z.object({
  upToSeq: z.number().int().min(1).max(MAX_AFTER_SEQ).optional(),
});
