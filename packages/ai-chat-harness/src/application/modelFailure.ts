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

/**
 * Why a model call failed. The loop reads this only from an error's `reason`
 * property, and only these values. Any other error stays a plain failure.
 *
 * The sentences below are the same as `model_*` in `MODEL_END_REASON_MESSAGES`
 * (`@kwkevinchan/backstage-plugin-ai-chat-common`). This package cannot depend
 * on that one.
 *
 * @public
 */
export type ModelFailureReason =
  | 'unreachable'
  | 'timeout'
  | 'rate_limited'
  | 'server_error'
  | 'rejected'
  | 'invalid_response'
  | 'interrupted'
  | 'output_limit'
  | 'content_filter'
  | 'empty';

const MODEL_FAILURE_REASONS: readonly ModelFailureReason[] = [
  'unreachable',
  'timeout',
  'rate_limited',
  'server_error',
  'rejected',
  'invalid_response',
  'interrupted',
  'output_limit',
  'content_filter',
  'empty',
];

/** Fixed text for a failed run. Not the text of a completed, cut-off answer. */
const FAILED_MESSAGES: Record<ModelFailureReason, string> = {
  unreachable: 'Could not reach the model server.',
  timeout: 'The model server did not answer in time.',
  rate_limited:
    'The model server is receiving too many requests. Wait a moment, then retry.',
  server_error: 'The model server had an error.',
  rejected:
    'The model server refused the request. If it happens again, contact your administrator.',
  invalid_response: 'The model server sent an answer that could not be read.',
  interrupted:
    'The connection to the model server ended before the answer was complete.',
  output_limit: 'The model reached its output limit before it gave an answer.',
  content_filter: 'The model refused, or the model server filtered the answer.',
  empty: 'The model gave no answer.',
};

const REASON_SET: ReadonlySet<string> = new Set(MODEL_FAILURE_REASONS);

/**
 * The failure reason an error carries, when it is one of the fixed values.
 * Anything else, including a reason nested on `cause`, is not a reason.
 */
export function failureReasonOf(
  error: unknown,
): ModelFailureReason | undefined {
  if (typeof error !== 'object' || error === null || !('reason' in error)) {
    return undefined;
  }
  const reason = (error as { reason?: unknown }).reason;
  return typeof reason === 'string' && REASON_SET.has(reason)
    ? (reason as ModelFailureReason)
    : undefined;
}

/** The fixed sentence for a failed model call of this reason. */
export function modelFailureMessage(reason: ModelFailureReason): string {
  return FAILED_MESSAGES[reason];
}
