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
  AsyncTaskSnapshot,
  AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** One task of the index, with the session that dispatched it. */
export type IndexedAsyncTask = {
  sessionId: string;
  snapshot: AsyncTaskSnapshot;
  createdAt: string;
  updatedAt: string;
};

/**
 * The latest snapshot of every long task, by owner. The dispatch of a task and
 * the notes about it are indexed by the item log as they are written; a status
 * that was read without writing a note is given with `record`.
 */
export interface AsyncTaskIndex {
  /**
   * Writes the snapshot of a task of the session. An older snapshot than the
   * stored one is left out.
   */
  record(input: {
    sessionId: string;
    ownerRef: string;
    snapshot: AsyncTaskSnapshot;
  }): Promise<void>;

  /** The tasks of the owner in one of `statuses`, the latest change first. */
  listByOwner(input: {
    ownerRef: string;
    statuses: readonly AsyncTaskStatus[];
    limit: number;
  }): Promise<IndexedAsyncTask[]>;
}
