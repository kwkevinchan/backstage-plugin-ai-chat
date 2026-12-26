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
  StartAsyncTaskRequest,
  StartAsyncTaskResponse,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Principal } from '../../../domain';
import { parse } from '../schemas/parse';
import { startAsyncTaskBody } from '../schemas/asyncTasks';
import type {
  ReadAsyncTask,
  ReauthAsyncTask,
  StartAsyncTask,
} from '../../../application';

export type AsyncTaskUseCases = {
  readAsyncTask: ReadAsyncTask;
  startAsyncTask: StartAsyncTask;
  reauthAsyncTask: ReauthAsyncTask;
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

  /** `POST /sessions/:id/async-tasks` */
  start(
    principal: Principal,
    sessionId: string,
    body: unknown,
  ): Promise<StartAsyncTaskResponse> {
    const parsed: StartAsyncTaskRequest = parse(startAsyncTaskBody, body);
    return this.useCases.startAsyncTask.execute({
      principal,
      sessionId,
      sourceId: parsed.sourceId,
      input: parsed.input,
    });
  }

  /** `POST /sessions/:id/async-tasks/:taskId/reauth` */
  reauth(
    principal: Principal,
    sessionId: string,
    taskId: string,
  ): Promise<void> {
    return this.useCases.reauthAsyncTask.execute({
      principal,
      sessionId,
      taskId,
    });
  }
}
