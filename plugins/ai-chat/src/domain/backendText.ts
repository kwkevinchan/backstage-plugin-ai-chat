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

import type { Translate } from '../translation';

type Params = Record<string, string>;

/**
 * What the chat says for an error of the backend, by its `code`. In English it
 * is the message of the backend.
 */
const BACKEND_ERROR_TEXT = new Map<
  string,
  (t: Translate, params: Params) => string
>([
  ['ASYNC_TASK_POLL_LIMITED', t => t('backendError.pollLimited')],
  [
    'ATTACHMENT_TOO_LARGE',
    (t, { maxBytes }) => t('backendError.imageTooLarge', { maxBytes }),
  ],
  [
    'DELEGATION_DRAFT_CONFLICT',
    (t, { draftId, status }) =>
      status
        ? t('backendError.draftDecided', { draftId, status })
        : t('backendError.draftDecidedOnly', { draftId }),
  ],
  ['DELEGATION_DRAFT_EMPTY_STEPS', t => t('backendError.draftEmptySteps')],
  [
    'DELEGATION_DRAFT_FORMAT_INVALID',
    t => t('backendError.draftFormatInvalid'),
  ],
  ['DELEGATION_DRAFT_TIMEOUT', t => t('backendError.draftTimeout')],
  [
    'DELEGATION_ENTITY_DENIED',
    (t, { entityRef }) => t('backendError.entityDenied', { entityRef }),
  ],
  ['DELEGATION_IDP_TOKEN_REQUIRED', t => t('backendError.signInRequired')],
  [
    'EXPIRED_SESSION_NOT_FOUND',
    (t, { sessionId }) =>
      t('backendError.expiredSessionNotFound', { sessionId }),
  ],
  ['IMAGES_NOT_SUPPORTED', t => t('backendError.imagesNotSupported')],
  ['INVALID_RUN_TRANSITION', t => t('backendError.runChanged')],
  ['LEASE_LOST', t => t('backendError.runChanged')],
  ['LIVE_SHARING_DISABLED', t => t('backendError.liveSharingDisabled')],
  ['MEMORY_FULL', (t, { limit }) => t('backendError.memoryFull', { limit })],
  ['MEMORY_TOO_LONG', (t, { max }) => t('backendError.memoryTooLong', { max })],
  [
    'MODEL_NOT_ALLOWED',
    (t, { modelId }) => t('backendError.modelNotAllowed', { modelId }),
  ],
  [
    'RUN_ALREADY_ACTIVE',
    (t, { sessionId }) => t('backendError.runAlreadyActive', { sessionId }),
  ],
  [
    'RUN_NOT_WAITING',
    (t, { runId }) => t('backendError.runNotWaiting', { runId }),
  ],
  [
    'SESSION_NOT_FOUND',
    (t, { sessionId }) => t('backendError.sessionNotFound', { sessionId }),
  ],
  [
    'SHARE_NOT_FOUND',
    (t, { shareId }) => t('backendError.shareNotFound', { shareId }),
  ],
  [
    'SIGNED_IN_SHARING_DISABLED',
    t => t('backendError.signedInSharingDisabled'),
  ],
  [
    'TOOL_CALL_NOT_WAITING',
    (t, { callId }) => t('backendError.toolCallNotWaiting', { callId }),
  ],
  [
    'TOO_MANY_ACTIVE_RUNS',
    (t, { limit }) => t('backendError.tooManyRuns', { limit }),
  ],
  [
    'TOO_MANY_ATTACHMENTS',
    (t, { max }) => t('backendError.tooManyImages', { max }),
  ],
  [
    'TOO_MANY_IMAGE_BYTES',
    (t, { runId, max }) => t('backendError.tooManyImageBytes', { runId, max }),
  ],
  [
    'TOO_MANY_PENDING_ATTACHMENTS',
    (t, { sessionId, max }) =>
      t('backendError.tooManyPendingImages', { sessionId, max }),
  ],
  [
    'TOO_MANY_REFERENCES',
    (t, { max }) => t('backendError.tooManyReferences', { max }),
  ],
  [
    'UNSUPPORTED_ATTACHMENT_TYPE',
    (t, { mediaType }) =>
      t('backendError.imageTypeNotSupported', { mediaType }),
  ],
]);

/** What a failed tool call says, by the `code` of its result. */
const TOOL_ERROR_TEXT = new Map<
  string,
  (t: Translate, params: Params) => string
>([
  ['answer_cut_off', t => t('toolError.answerCutOff')],
  ['tool_failed', t => t('toolError.failed')],
  ['tool_hook_failed', t => t('toolError.hookFailed')],
  ['tool_no_result', t => t('toolError.noResult')],
  ['tool_reported_error', t => t('toolError.reported')],
  ['tool_timeout', (t, { seconds }) => t('toolError.timeout', { seconds })],
  [
    'tool_timeout_write',
    (t, { seconds }) => t('toolError.timeoutWrite', { seconds }),
  ],
]);

/** A text of the backend that may have a translation, as it was sent. */
type CodedText = { code?: unknown; params?: unknown };

function textOfCode(
  texts: typeof BACKEND_ERROR_TEXT,
  t: Translate,
  { code, params }: CodedText,
): string | undefined {
  const text = typeof code === 'string' ? texts.get(code) : undefined;
  const values = Object.entries(params ?? {}).map(([name, value]) => [
    name,
    String(value),
  ]);
  return text?.(t, Object.fromEntries(values));
}

/** The text for an error of the backend, or `undefined` for a code without one. */
export function backendErrorText(
  t: Translate,
  error: CodedText,
): string | undefined {
  return textOfCode(BACKEND_ERROR_TEXT, t, error);
}

/**
 * The error text of a failed tool call: the one for its code, or the text that
 * the backend sent (`result`).
 */
export function toolErrorText(
  t: Translate,
  call: { readonly result?: unknown; readonly artifact?: unknown },
): string {
  const coded = (call.artifact ?? {}) as CodedText;
  return textOfCode(TOOL_ERROR_TEXT, t, coded) ?? String(call.result);
}
