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
  ConflictError,
  CustomErrorBase,
  InputError,
  NotFoundError,
  ServiceUnavailableError,
} from '@backstage/errors';
import { InvalidRunTransition, LeaseLost } from '@kwkevinchan/ai-chat-harness';
import {
  ChatDomainError,
  AgentNotFound,
  AttachmentInUse,
  AttachmentNotFound,
  AttachmentTooLarge,
  BackendBusy,
  DelegatedApprovalForbidden,
  DelegationAlreadyActive,
  DelegationDisabled,
  DelegationDraftConflict,
  DelegationDraftEmptySteps,
  DelegationDraftFormatInvalid,
  DelegationDraftNotFound,
  DelegationDraftInformationMissing,
  DelegationDraftInputInvalid,
  DelegationDraftTimeout,
  DelegationDraftUserMessageMissing,
  DelegationEntityDenied,
  DelegationIdpTokenRequired,
  DelegationNotFound,
  DelegationOAuthStateInvalid,
  DelegationOfflineTokenRequired,
  DelegationWorkflowError,
  EmptyMessage,
  ExpiredSessionNotFound,
  ImagesNotSupported,
  InsertNotSupported,
  InsertLimitReached,
  InvalidAttachment,
  InvalidShare,
  LiveSharingDisabled,
  ModelNotAllowed,
  ModelSelectionNotSupported,
  NoActiveRun,
  NotSessionOwner,
  QueueChanged,
  QueuedMessageNotFound,
  QueueFull,
  ReasoningNotSupported,
  RetryNotSupported,
  RunAlreadyActive,
  RunNotFound,
  RunNotLast,
  RunNotRunning,
  RunStillStopping,
  RunNotWaiting,
  SessionNotFound,
  ShareNotFound,
  ShuttingDown,
  SignedInSharingDisabled,
  TooManyAttachments,
  TooManyImageBytes,
  TooManyReferences,
  TooManyPendingAttachments,
  AsyncTaskNotFound,
  AsyncTaskReauthFailed,
  DirectStartRejected,
  NotTaskRequester,
  AsyncTaskPollLimited,
  ToolCallNotFound,
  ToolCallNotWaiting,
  TooManyActiveRuns,
  UnknownAttachment,
  UnknownEntity,
  UnknownToolset,
  UnsupportedAttachmentType,
} from '../../domain';

/**
 * An error whose `name` is the name of the domain error, so a screen can tell
 * apart the errors that share a status code (`QueueFull` and `QueueChanged`
 * are both 409). The status is set on the error: the error handler of Backstage
 * reads it from there, and from the name only for its own error classes.
 */
class NamedHttpError extends CustomErrorBase {
  readonly statusCode: number;

  constructor(name: string, statusCode: number, message: string) {
    super(message);
    this.name = name;
    this.statusCode = statusCode;
  }
}

type ErrorClass = abstract new (...args: never[]) => Error;

/** The answer keeps the name of the domain error in `error.name`. */
const named = (status: number) => (error: Error) =>
  new NamedHttpError(error.name, status, error.message);

/**
 * The answer of each kind of error. `NotSessionOwner`, `UnknownAttachment`,
 * `DelegationWorkflowError`, `DirectStartRejected`, and `AsyncTaskReauthFailed`
 * are mapped before this table in `toHttpError`; any other domain error that is
 * not here falls through as a 500.
 */
const ANSWERS: readonly [(error: Error) => Error, readonly ErrorClass[]][] = [
  [
    error => new NotFoundError(error.message),
    [SessionNotFound, RunNotFound, ToolCallNotFound, AsyncTaskNotFound],
  ],
  [
    error => new ConflictError(error.message),
    [RunAlreadyActive, RunNotWaiting, ToolCallNotWaiting],
  ],
  [
    error => new InputError(error.message),
    [UnknownToolset, AgentNotFound, UnknownEntity],
  ],
  [error => new ServiceUnavailableError(error.message), [ShuttingDown]],
  [
    () => new ConflictError('The run changed in the meantime. Try again.'),
    [LeaseLost, InvalidRunTransition],
  ],
  [
    named(400),
    [
      RetryNotSupported,
      DelegationIdpTokenRequired,
      DelegationDraftUserMessageMissing,
      DelegationDraftInformationMissing,
      DelegationDraftInputInvalid,
      DelegationEntityDenied,
      DelegationOAuthStateInvalid,
      InvalidShare,
      LiveSharingDisabled,
      SignedInSharingDisabled,
      InvalidAttachment,
      TooManyAttachments,
      TooManyReferences,
      ImagesNotSupported,
      TooManyImageBytes,
      EmptyMessage,
      ModelNotAllowed,
      ReasoningNotSupported,
      ModelSelectionNotSupported,
    ],
  ],
  [named(403), [DelegatedApprovalForbidden, NotTaskRequester]],
  [
    named(404),
    [
      DelegationDisabled,
      DelegationNotFound,
      DelegationDraftNotFound,
      ExpiredSessionNotFound,
      ShareNotFound,
      QueuedMessageNotFound,
      AttachmentNotFound,
    ],
  ],
  [
    named(409),
    [
      RunNotRunning,
      RunStillStopping,
      RunNotLast,
      InsertLimitReached,
      NoActiveRun,
      QueueFull,
      QueueChanged,
      DelegationAlreadyActive,
      DelegationDraftConflict,
      TooManyPendingAttachments,
      AttachmentInUse,
      InsertNotSupported,
    ],
  ],
  [named(413), [AttachmentTooLarge]],
  [named(415), [UnsupportedAttachmentType]],
  [named(429), [TooManyActiveRuns, AsyncTaskPollLimited]],
  [
    named(502),
    [
      DelegationDraftFormatInvalid,
      DelegationDraftEmptySteps,
      DelegationOfflineTokenRequired,
    ],
  ],
  [named(503), [BackendBusy]],
  [named(504), [DelegationDraftTimeout]],
];

/**
 * The error of a use case as the error that Backstage answers with.
 *
 * - Not found, and not the owner: 404, with the same text. Another user's
 *   session looks like a session that does not exist. The same holds for an
 *   expired session (`ExpiredSessionNotFound` in `error.name`).
 * - A run is active, or a call or a run is not in the state the request needs:
 *   409. The errors of the input phase (a message that cannot be inserted or
 *   queued, a queue that changed) keep their own name in `error.name`.
 * - The errors of an image: the type is not supported 415, the image is too
 *   large 413, the content or the name is not usable 400, the session has
 *   too many images in no message 409, and a message that names an image of
 *   another session 400 (`AttachmentNotFound`); the image itself, when read
 *   by its id, is 404. A message with too many images, with images for a model
 *   that cannot read them, or with more image bytes than the run may have: 400.
 * - A toolset or an agent that the request names and does not exist: 400.
 * - The user has as many runs going on as `aiChat.runsPerUser` allows: 429,
 *   with `TooManyActiveRuns` in `error.name`.
 * - The backend is shutting down: 503. The route adds `Retry-After`, so a
 *   client sends the request again and the load balancer can give it to a
 *   backend that is up.
 * - The backend runs as many runs as `aiChat.concurrentRunsLimit` allows:
 *   503, with `BackendBusy` in `error.name`. The route adds `Retry-After`.
 * - The run was taken over or ended by someone else in the meantime
 *   (`LeaseLost`, `InvalidRunTransition`): 409.
 * - Each answer has the `code` of the error, and its `params` when the message
 *   has values in it.
 * - An error of Backstage (such as the 400 of a bad body) stays as it is.
 * - Any other error is returned unchanged so Backstage's default error handler
 *   logs the original message and stack and filters internal errors such as
 *   `DatabaseError` from the response.
 */
export function toHttpError(error: unknown): unknown {
  if (error instanceof NotSessionOwner) {
    return toHttpError(new SessionNotFound(error.sessionId));
  }
  const answer = answerOf(error);
  if (answer === error) return error;
  // A client finds its own text for the error by `code`, and puts `params` in.
  const { code, params } = error as Pick<ChatDomainError, 'code' | 'params'>;
  return Object.assign(answer as Error, { code, ...(params && { params }) });
}

function answerOf(error: unknown): unknown {
  if (error instanceof UnknownAttachment) {
    return new NamedHttpError('AttachmentNotFound', 400, error.message);
  }
  if (
    error instanceof DelegationWorkflowError ||
    error instanceof DirectStartRejected ||
    error instanceof AsyncTaskReauthFailed
  ) {
    return new NamedHttpError(error.name, error.statusCode, error.message);
  }
  if (!(error instanceof Error)) return error;
  const answer = ANSWERS.find(([, classes]) =>
    classes.some(errorClass => error instanceof errorClass),
  );
  return answer ? answer[0](error) : error;
}
