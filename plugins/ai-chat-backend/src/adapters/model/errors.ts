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

import { APICallError } from 'ai';

/**
 * An error of a model call that is safe to log: the class name and an HTTP
 * status, never the body of the server, the URL, or conversation content
 * (O-01).
 */
export class ModelRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'ModelRequestError';
  }
}

/**
 * Turns an SDK or fetch error into {@link ModelRequestError}. The message
 * never includes the response body, the request URL, or secrets.
 */
export function toModelRequestError(
  error: unknown,
  timeout: AbortSignal,
  caller?: AbortSignal,
): ModelRequestError {
  if (error instanceof ModelRequestError) return error;
  if (caller?.aborted) {
    return new ModelRequestError(
      'The request to the model server was cancelled',
    );
  }
  if (timeout.aborted) {
    return new ModelRequestError('The model server did not answer in time');
  }
  if (APICallError.isInstance(error)) {
    const status = statusOf(error.statusCode);
    return new ModelRequestError(
      status !== undefined
        ? `The model server answered ${status}`
        : 'The model call failed.',
      status,
    );
  }
  const name = error instanceof Error ? error.name : undefined;
  if (name === 'AbortError' || name === 'TimeoutError') {
    return new ModelRequestError('The model server did not answer in time');
  }
  if (typeof name === 'string' && name.startsWith('AI_')) {
    return new ModelRequestError('The model call failed.');
  }
  const cause = (error as { cause?: { code?: string } } | null)?.cause?.code;
  return new ModelRequestError(
    `Could not reach the model server${cause ? ` (${cause})` : ''}`,
  );
}

function statusOf(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 599
    ? value
    : undefined;
}
