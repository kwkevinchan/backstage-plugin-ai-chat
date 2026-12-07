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

import type { AsyncTaskSnapshot } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Principal } from '../../domain';

/**
 * Reads the latest status of one task through the configured status action.
 * `undefined` means the source was skipped or failed; the caller keeps the
 * stored snapshot. An implementation must not throw for a source failure.
 */
export interface AsyncTaskRefresher {
  refresh(args: {
    snapshot: AsyncTaskSnapshot;
    principal: Principal;
    sessionId: string;
    signal: AbortSignal;
  }): Promise<AsyncTaskSnapshot | undefined>;
}

/**
 * How often one user may read one source through the status route.
 * `false` means the caller should wait.
 */
export interface AsyncTaskPollLimiter {
  take(userRef: string, sourceId: string): boolean;
}
