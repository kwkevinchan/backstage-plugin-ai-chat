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

/** The values in the message of an error, by name. */
export type ErrorParams = Readonly<Record<string, string | number>>;

/** Base class of the errors of the host. `code` tells the kinds apart without `instanceof`. */
export class ChatDomainError extends Error {
  readonly code: string;
  /** The values in `message`, for a client that has its own text for `code`. */
  readonly params?: ErrorParams;

  constructor(code: string, message: string, params?: ErrorParams) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.params = params;
  }
}
