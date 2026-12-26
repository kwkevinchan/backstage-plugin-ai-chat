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

import { InputError } from '@backstage/errors';
import {
  isEntityRef,
  isPagePath,
  isReferenceUrl,
  MAX_MESSAGE_LENGTH,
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
  MAX_REFERENCE_TEXT_LENGTH,
  MAX_REFERENCE_TITLE_LENGTH,
  MAX_REFERENCES_PER_MESSAGE,
  MAX_TITLE_LENGTH,
  type AppendDelegationMessageRequest,
  type ApproveDelegationStepRequest,
  type CreateChatSessionRequest,
  type CreateChatShareRequest,
  type DecideToolCallRequest,
  type InsertChatMessageRequest,
  type InsertQueuedMessageRequest,
  type PortalSummary,
  type QueueChatMessageRequest,
  type ReorderQueueRequest,
  type ResumeChatRunRequest,
  type SendChatMessageRequest,
  type StartAsyncTaskRequest,
  type UpdateChatSessionRequest,
  type UpdateChatShareRequest,
  type UpdateQueuedMessageRequest,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { JsonValue } from '@kwkevinchan/ai-chat-harness';
import type { JsonObject } from '@backstage/types';
import { z } from 'zod';
import { normalizeEntityRef } from '../../domain';
import {
  decodeExpiredSessionCursor,
  decodeSessionCursor,
  MAX_CURSOR_LENGTH,
} from './listCursor';

// PostgreSQL cannot store a NUL character in a text column.
const noNul = (text: string) => !text.includes('\u0000');
const NUL_MESSAGE = 'must not contain a NUL character';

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

/** Reusable bounded string primitive that rejects PostgreSQL-illegal NUL bytes. */
function noNulString(max: number, options?: { min?: number; trim?: boolean }) {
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
function requestContract<TDto>() {
  return <S extends z.ZodType<TDto>>(schema: S): S => schema;
}

const id = noNulString(255, { min: 1 });
const title = noNulString(MAX_TITLE_LENGTH, { min: 1, trim: true });

const entityRefField = z
  .string()
  .min(1)
  .max(255)
  .refine(
    isEntityRef,
    'must be an entity reference like component:default/name',
  );

/** An entity ref with a kind: the catalog cannot read an entity without one. */
const entityRefWithKindField = z
  .string()
  .min(1)
  .max(255)
  .refine(
    value => isEntityRef(value) && normalizeEntityRef(value) !== undefined,
    'must be an entity reference with a kind, like component:default/name',
  );

const pageLimit = z.coerce.number().int().min(1).max(200);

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

const page = z.object({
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

const reasoningEffort = z.enum(['low', 'medium', 'high']);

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

export const authorizeDelegationDraftBody = z.object({
  redirectAfter: noNulString(512, { min: 1 }).optional(),
});

export const approveDelegationStepBody =
  requestContract<ApproveDelegationStepRequest>()(
    z.object({
      stepId: id,
      decision: z.enum(['approve', 'reject']),
      reason: noNulString(1000, { trim: true }).optional(),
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

const sourceId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

const jsonObject = z.custom<JsonObject>(
  value => typeof value === 'object' && value !== null && !Array.isArray(value),
  'must be an object',
);

export const startAsyncTaskBody = requestContract<StartAsyncTaskRequest>()(
  z.object({
    sourceId,
    input: jsonObject,
  }),
);

/**
 * The images of a message, by attachment id. The number the administrator
 * allows is checked by the use case; this is the bound of the shape.
 */
const attachmentIds = z
  .array(id)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, 'must not repeat an id');

/**
 * The text of a message. Empty text is allowed: a message with no text is
 * accepted when it has at least one image. Changing a queued message still
 * requires text (`nonEmptyMessageText`).
 */
const messageText = noNulString(MAX_MESSAGE_LENGTH, { trim: true });
const nonEmptyMessageText = noNulString(MAX_MESSAGE_LENGTH, {
  min: 1,
  trim: true,
});

/**
 * The references of a message (B-04). The model reads them, so the link of a
 * text snippet is an `http:` or `https:` URL or a path, and the entity is a
 * ref the catalog can read. The number the administrator allows is checked
 * by the use case; this is the most it may be.
 */
const references = z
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
const messageBodyShape = {
  text: messageText,
  attachmentIds: attachmentIds.optional(),
  page: page.optional(),
  references: references.optional(),
};

const hasTextOrImage = (body: { text: string; attachmentIds?: string[] }) =>
  body.text.length > 0 || (body.attachmentIds?.length ?? 0) > 0;

const messageBody = z.object(messageBodyShape).refine(hasTextOrImage, {
  message: 'must have text or at least one image',
  path: ['text'],
});

/**
 * What the client says the portal has. Any value is taken: what is not valid
 * is left out later (`sanitizePortalSummary`), and the message goes on.
 */
const portal = z.custom<PortalSummary>().optional();

export const sendMessageBody = requestContract<SendChatMessageRequest>()(
  z
    .object({
      ...messageBodyShape,
      portal,
      modelId: id.optional(),
      reasoningEffort: reasoningEffort.optional(),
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

export const uploadAttachmentQuery = z.object({
  name: noNulString(1000, { min: 1 }),
});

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

export const decisionBody = requestContract<DecideToolCallRequest>()(
  z.object({
    approved: z.boolean(),
    page: page.optional(),
  }),
);

export const resumeBody = requestContract<ResumeChatRunRequest>()(
  z.object({ page: page.optional() }),
);

/**
 * A cursor of a list: the text the last page gave as `nextCursor`. Text that
 * is not a cursor of that list is a 400.
 */
function cursorOf<T>(decode: (text: string) => T | undefined) {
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

/** The query of `GET /expired-sessions`. */
export const expiredListQuery = z.object({
  limit: pageLimit.optional(),
  cursor: cursorOf(decodeExpiredSessionCursor),
});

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

/** The largest value of a PostgreSQL `integer`, the type of `seq`. */
const MAX_AFTER_SEQ = 2147483647;

export const afterSeqQuery = z.object({
  afterSeq: z.coerce.number().int().min(0).max(MAX_AFTER_SEQ).optional(),
});

export const forkSessionBody = z.object({
  upToSeq: z.number().int().min(1).max(MAX_AFTER_SEQ).optional(),
});

/**
 * Single-source registry mapping every JSON request-body operation in
 * `src/schema/openapi.yaml` to its runtime Zod schema (which is compile-time
 * bound to its `@kwkevinchan/backstage-plugin-ai-chat-common` request DTO).
 */
export const REQUEST_BODY_CONTRACTS: Record<string, z.ZodTypeAny> = {
  'POST /sessions': createSessionBody,
  'PATCH /sessions/{id}': updateSessionBody,
  'POST /sessions/{id}/async-tasks': startAsyncTaskBody,
  'POST /sessions/{id}/runs': sendMessageBody,
  'POST /sessions/{id}/runs/{runId}/messages': insertMessageBody,
  'POST /sessions/{id}/queue': queueMessageBody,
  'PUT /sessions/{id}/queue/order': reorderQueueBody,
  'PATCH /sessions/{id}/queue/{queuedId}': updateQueuedMessageBody,
  'POST /sessions/{id}/queue/{queuedId}/insert': insertQueuedMessageBody,
  'POST /sessions/{id}/tool-calls/{callId}/decision': decisionBody,
  'POST /sessions/{id}/resume': resumeBody,
  'POST /sessions/{id}/shares': createShareBody,
  'PATCH /sessions/{id}/shares/{shareId}': updateShareBody,
  'POST /sessions/{id}/fork': forkSessionBody,
  'POST /sessions/{id}/delegations/drafts/{draftId}/authorize':
    authorizeDelegationDraftBody,
  'POST /sessions/{id}/delegations/{delegationId}/approve-step':
    approveDelegationStepBody,
  'POST /sessions/{id}/delegations/{delegationId}/messages':
    appendDelegationMessageBody,
  'POST /sessions/{id}/delegations/{delegationId}/stop': stopDelegationBody,
};

/** The parsed value, or an `InputError` (400) that names the fields. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw new InputError(
      `Invalid request: ${result.error.issues
        .map(i => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ')}`,
    );
  }
  return result.data;
}
