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
 * An object store that holds the bytes of images, for `KnexAttachmentStore`.
 * The meta of an image stays in the `attachments` table.
 */
export interface AttachmentObjects {
  /** The key of the object of an image. */
  keyOf(sessionId: string, attachmentId: string): string;
  put(key: string, bytes: Uint8Array, mediaType: string): Promise<void>;
  /**
   * Undefined when there is no object at `key`. The read stops when the
   * signal aborts.
   */
  get(
    key: string,
    opts?: { signal?: AbortSignal },
  ): Promise<Uint8Array | undefined>;
  /** False when there is no object at `from`. */
  copy(from: string, to: string): Promise<boolean>;
  /**
   * Deletes the objects; a key without an object counts as deleted. Returns
   * the keys whose objects are gone. A key it could not delete is left out.
   */
  delete(keys: string[]): Promise<string[]>;
}
