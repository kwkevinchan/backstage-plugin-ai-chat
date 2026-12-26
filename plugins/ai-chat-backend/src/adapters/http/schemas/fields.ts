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

import { isEntityRef } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { z } from 'zod';
import { normalizeEntityRef } from '../../../domain';
import { MAX_CURSOR_LENGTH } from '../listCursor';

// PostgreSQL cannot store a NUL character in a text column.
export const noNul = (text: string) => !text.includes('\u0000');

export const NUL_MESSAGE = 'must not contain a NUL character';

/** Reusable bounded string primitive that rejects PostgreSQL-illegal NUL bytes. */
export function noNulString(
  max: number,
  options?: { min?: number; trim?: boolean },
) {
  let schema = z.string();
  if (options?.trim) schema = schema.trim();
  if (options?.min !== undefined) schema = schema.min(options.min);
  return schema.max(max).refine(noNul, NUL_MESSAGE);
}

/**
 * Compile-time contract assertion binding a runtime Zod schema to its shared
 * `@kwkevinchan/backstage-plugin-ai-chat-common` request DTO while preserving
 * the exact inferred schema type.
 */
export function requestContract<TDto>() {
  return <S extends z.ZodType<TDto>>(schema: S): S => schema;
}

export const id = noNulString(255, { min: 1 });

export const entityRefField = z
  .string()
  .min(1)
  .max(255)
  .refine(
    isEntityRef,
    'must be an entity reference like component:default/name',
  );

/** An entity ref with a kind: the catalog cannot read an entity without one. */
export const entityRefWithKindField = z
  .string()
  .min(1)
  .max(255)
  .refine(
    value => isEntityRef(value) && normalizeEntityRef(value) !== undefined,
    'must be an entity reference with a kind, like component:default/name',
  );

export const pageLimit = z.coerce.number().int().min(1).max(200);

export const reasoningEffort = z.enum(['low', 'medium', 'high']);

/**
 * A cursor of a list: the text the last page gave as `nextCursor`. Text that
 * is not a cursor of that list is a 400.
 */
export function cursorOf<T>(decode: (text: string) => T | undefined) {
  return z
    .string()
    .max(MAX_CURSOR_LENGTH)
    .transform((text, ctx) => {
      const cursor = decode(text);
      if (cursor === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'must be the nextCursor of an earlier page of this list',
        });
        return z.NEVER;
      }
      return cursor;
    })
    .optional();
}

/** The largest value of a PostgreSQL `integer`, the type of `seq`. */
export const MAX_AFTER_SEQ = 2147483647;

export const afterSeqQuery = z.object({
  afterSeq: z.coerce.number().int().min(0).max(MAX_AFTER_SEQ).optional(),
});
