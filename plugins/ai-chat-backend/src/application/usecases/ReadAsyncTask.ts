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

import {
  publicAsyncTask,
  isTerminalAsyncTaskStatus,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  AsyncTaskNotFound,
  AsyncTaskPollLimited,
  type Principal,
} from '../../domain';
import { latestAsyncTask } from '../asyncTaskNotes';
import type {
  AccessControl,
  AsyncTaskPollLimiter,
  AsyncTaskRefresher,
  SessionRepository,
  ShareRepository,
} from '../ports';
import { authorizeRead } from '../sessionRead';

/**
 * The status of one task this session dispatched. The caller must be allowed
 * to read the session. A task that is not in the session's tool results is
 * not found. A failing status source returns the stored snapshot.
 */
export class ReadAsyncTask {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      shares: ShareRepository;
      access: AccessControl;
      items: ItemLog;
      refresher?: AsyncTaskRefresher;
      limiter?: AsyncTaskPollLimiter;
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
    taskId: string;
  }): Promise<AsyncTaskSnapshot> {
    await authorizeRead(this.deps, input.sessionId, input.principal);
    const stored = latestAsyncTask(
      await this.deps.items.read(input.sessionId),
      input.taskId,
    );
    if (!stored) throw new AsyncTaskNotFound(input.taskId);
    if (
      this.deps.limiter &&
      !this.deps.limiter.take(input.principal.userRef, stored.sourceId)
    ) {
      throw new AsyncTaskPollLimited();
    }
    if (!this.deps.refresher || isTerminalAsyncTaskStatus(stored.status)) {
      return publicAsyncTask(stored);
    }
    try {
      const signal = AbortSignal.timeout(4000);
      const next = await this.deps.refresher.refresh({
        snapshot: stored,
        principal: input.principal,
        sessionId: input.sessionId,
        signal,
      });
      return publicAsyncTask(next ?? stored);
    } catch {
      return publicAsyncTask(stored);
    }
  }
}
