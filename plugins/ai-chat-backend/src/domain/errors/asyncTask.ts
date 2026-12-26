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

import { ChatDomainError } from './base';

/** A direct start was refused before a run was created. */
export class DirectStartRejected extends ChatDomainError {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super('DIRECT_START_REJECTED', message);
    this.statusCode = statusCode;
  }
}

/** The caller owns the session but did not request this task. */
export class NotTaskRequester extends ChatDomainError {
  constructor() {
    super(
      'NOT_TASK_REQUESTER',
      'Only the user who started this task can sign in again for it',
    );
  }
}

/** A re-login could not be completed. Nothing was signaled when exchange failed. */
export class AsyncTaskReauthFailed extends ChatDomainError {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super('ASYNC_TASK_REAUTH_FAILED', message);
    this.statusCode = statusCode;
  }
}

/** The session has no dispatched task with this id. */
export class AsyncTaskNotFound extends ChatDomainError {
  constructor(taskId: string) {
    super('ASYNC_TASK_NOT_FOUND', `There is no task ${taskId}`);
  }
}

/**
 * The caller asked for task status more often than the source allows.
 * `retryAfterSeconds` is how long to wait.
 */
export class AsyncTaskPollLimited extends ChatDomainError {
  readonly retryAfterSeconds = 60;

  constructor() {
    super(
      'ASYNC_TASK_POLL_LIMITED',
      'Too many task status requests. Try again in a minute.',
    );
  }
}
