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

/** There is no run with this id. */
export class RunNotFound extends ChatDomainError {
  constructor(runId: string) {
    super('RUN_NOT_FOUND', `There is no run ${runId}`);
  }
}

/** The session has a run that has not ended (H-03). */
export class RunAlreadyActive extends ChatDomainError {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(
      'RUN_ALREADY_ACTIVE',
      `Session ${sessionId} already has a run that has not ended`,
      { sessionId },
    );
    this.sessionId = sessionId;
  }
}

/** The session has no tool call with this id. */
export class ToolCallNotFound extends ChatDomainError {
  constructor(callId: string) {
    super('TOOL_CALL_NOT_FOUND', `There is no tool call ${callId}`);
  }
}

/** The tool call does not wait for a decision: it has a result, or needs none. */
export class ToolCallNotWaiting extends ChatDomainError {
  constructor(callId: string) {
    super(
      'TOOL_CALL_NOT_WAITING',
      `Tool call ${callId} does not wait for a decision`,
      { callId },
    );
  }
}

/** The run does not wait for an approval (any more). */
export class RunNotWaiting extends ChatDomainError {
  constructor(runId: string) {
    super('RUN_NOT_WAITING', `Run ${runId} does not wait for an approval`, {
      runId,
    });
  }
}

/**
 * The user has `aiChat.runsPerUser` runs going on (`running` or
 * `waiting_approval`) in their sessions, and no other run may start (P-05).
 */
export class TooManyActiveRuns extends ChatDomainError {
  constructor(limit: number) {
    super(
      'TOO_MANY_ACTIVE_RUNS',
      `You have ${limit} runs going on. Wait for one to end, or stop one.`,
      { limit },
    );
  }
}

/**
 * This backend runs as many runs as `aiChat.concurrentRunsLimit` allows, and
 * no run was started. Another backend may have a place: the client tries again
 * after `retryAfterSeconds`, through the load balancer.
 */
export class BackendBusy extends ChatDomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(
      'BACKEND_BUSY',
      'This backend runs as many runs as it may. Try again.',
    );
  }
}

/** This backend is shutting down and takes no new runs (H-11). */
export class ShuttingDown extends ChatDomainError {
  constructor() {
    super('SHUTTING_DOWN', 'The backend is shutting down');
  }
}

/**
 * A message cannot be inserted: the run is not `running` (it waits for an
 * approval or has ended), it is another run than the one the request names, or
 * its lease has expired (IN-11).
 */
export class RunNotRunning extends ChatDomainError {
  constructor(runId: string) {
    super('RUN_NOT_RUNNING', `Run ${runId} does not take inserted messages`);
  }
}

/** The run cannot be retried because it is no longer the last run of the session. */
export class RunNotLast extends ChatDomainError {
  constructor(runId: string) {
    super('RUN_NOT_LAST', `Run ${runId} is not the last run of the session`);
  }
}

/** Retry is not supported for agents backed by an external runtime. */
export class RetryNotSupported extends ChatDomainError {
  constructor(agentId: string) {
    super(
      'RETRY_NOT_SUPPORTED',
      `Agent ${agentId} uses an external runtime and does not support retry`,
    );
  }
}

/** The run has taken as many inserted messages as it may (IN-10). */
export class InsertLimitReached extends ChatDomainError {
  constructor(runId: string, max: number) {
    super(
      'INSERT_LIMIT_REACHED',
      `Run ${runId} has taken ${max} inserted messages already`,
    );
  }
}

/**
 * The run cannot end: a message was inserted after the model began its last
 * answer, so the model has not read it (IN-11). The run stays `running`.
 */
export class UnreadMessages extends ChatDomainError {
  constructor(runId: string) {
    super(
      'UNREAD_MESSAGES',
      `Run ${runId} has messages the model did not read`,
    );
  }
}

/** A message cannot be queued: the session has no run that has not ended. */
export class NoActiveRun extends ChatDomainError {
  constructor(sessionId: string) {
    super('NO_ACTIVE_RUN', `Session ${sessionId} has no run to queue behind`);
  }
}

/** The queue of the session is full (IN-13). */
export class QueueFull extends ChatDomainError {
  constructor(sessionId: string, max: number) {
    super(
      'QUEUE_FULL',
      `The queue of session ${sessionId} has ${max} messages`,
    );
  }
}

/** The ids of a reorder are not the ids in the queue: another tab changed it. */
export class QueueChanged extends ChatDomainError {
  constructor(sessionId: string) {
    super('QUEUE_CHANGED', `The queue of session ${sessionId} changed`);
  }
}

/** The run that was told to stop has not ended in time. */
export class RunStillStopping extends ChatDomainError {
  constructor(sessionId: string) {
    super(
      'RUN_STILL_STOPPING',
      `The run of session ${sessionId} has not stopped yet; try again`,
    );
  }
}

/** The queued message is gone: deleted, or already sent. */
export class QueuedMessageNotFound extends ChatDomainError {
  constructor(queuedId: string) {
    super('QUEUED_MESSAGE_NOT_FOUND', `There is no queued message ${queuedId}`);
  }
}

/** A message has more references than `maxPerMessage` (B-04). */
export class TooManyReferences extends ChatDomainError {
  constructor(max: number) {
    super(
      'TOO_MANY_REFERENCES',
      `A message may have at most ${max} references`,
      { max },
    );
  }
}

/** The session's external agent runtime does not support mid-run message insertion. */
export class InsertNotSupported extends ChatDomainError {
  constructor() {
    super(
      'INSERT_NOT_SUPPORTED',
      'This agent runtime does not support inserting messages into a running turn',
    );
  }
}

/** The message would have no text and no image (IN-09). */
export class EmptyMessage extends ChatDomainError {
  constructor() {
    super('EMPTY_MESSAGE', 'must have text or at least one image');
  }
}
