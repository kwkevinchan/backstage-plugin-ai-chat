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
import type { Principal } from '../../../domain';
import type { ReadAsyncTask } from '../../../application';

export type AsyncTaskUseCases = {
  readAsyncTask: ReadAsyncTask;
};

/** The status route for one task a session dispatched. */
export class AsyncTasksController {
  constructor(private readonly useCases: AsyncTaskUseCases) {}

  get(
    principal: Principal,
    sessionId: string,
    taskId: string,
  ): Promise<AsyncTaskSnapshot> {
    return this.useCases.readAsyncTask.execute({
      principal,
      sessionId,
      taskId,
    });
  }
}
