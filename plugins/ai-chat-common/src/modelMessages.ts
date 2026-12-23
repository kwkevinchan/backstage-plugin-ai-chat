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
 * Fixed English text for a model failure (`model_<reason>` stored on a failed
 * run) and for a completed answer that was cut off (`output_limit`,
 * `content_filter`). The backend and, later, the page use this map, so the
 * sentences cannot drift.
 *
 * A failed `output_limit` or `content_filter` (the model gave nothing to keep)
 * is `model_output_limit` or `model_content_filter`. The same words without
 * the `model_` prefix are the completed run, which kept the text.
 *
 * @public
 */
export const MODEL_END_REASON_MESSAGES = {
  model_unreachable: 'Could not reach the model server.',
  model_timeout: 'The model server did not answer in time.',
  model_rate_limited:
    'The model server is receiving too many requests. Wait a moment, then retry.',
  model_server_error: 'The model server had an error.',
  model_rejected:
    'The model server refused the request. If it happens again, contact your administrator.',
  model_invalid_response:
    'The model server sent an answer that could not be read.',
  model_interrupted:
    'The connection to the model server ended before the answer was complete.',
  model_output_limit:
    'The model reached its output limit before it gave an answer.',
  model_content_filter:
    'The model refused, or the model server filtered the answer.',
  model_empty: 'The model gave no answer.',
  output_limit: 'The answer is cut off: the model reached its output limit.',
  content_filter:
    'The model refused, or the model server filtered part of this answer.',
} as const;

/** One key of {@link MODEL_END_REASON_MESSAGES}. @public */
export type ModelEndReasonMessageKey = keyof typeof MODEL_END_REASON_MESSAGES;

/**
 * The fixed sentence for a stored `endReason`, or `undefined` when this map
 * does not know it (`error`, `max_steps`, `timeout`, and the rest).
 *
 * @public
 */
export function modelEndReasonMessage(endReason: string): string | undefined {
  if (
    Object.prototype.hasOwnProperty.call(MODEL_END_REASON_MESSAGES, endReason)
  ) {
    return MODEL_END_REASON_MESSAGES[endReason as ModelEndReasonMessageKey];
  }
  return undefined;
}
