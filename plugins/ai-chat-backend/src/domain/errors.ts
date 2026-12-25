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

/** Base class of the errors of the host. `code` tells the kinds apart without `instanceof`. */
export class ChatDomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

/** There is no session with this id. */
export class SessionNotFound extends ChatDomainError {
  constructor(sessionId: string) {
    super('SESSION_NOT_FOUND', `There is no session ${sessionId}`);
  }
}

/**
 * There is no expired session with this id that the caller owns (SE-07).
 * Another user's expired session reads the same as one that does not exist.
 */
export class ExpiredSessionNotFound extends ChatDomainError {
  constructor(sessionId: string) {
    super(
      'EXPIRED_SESSION_NOT_FOUND',
      `There is no expired session ${sessionId}`,
    );
  }
}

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
    );
    this.sessionId = sessionId;
  }
}

/** The caller is not the owner of the session. */
export class NotSessionOwner extends ChatDomainError {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super('NOT_SESSION_OWNER', `Not the owner of session ${sessionId}`);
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
    );
  }
}

/** The run does not wait for an approval (any more). */
export class RunNotWaiting extends ChatDomainError {
  constructor(runId: string) {
    super('RUN_NOT_WAITING', `Run ${runId} does not wait for an approval`);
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
    );
  }
}

/** There is no agent with this id. */
export class AgentNotFound extends ChatDomainError {
  constructor(agentId: string) {
    super('AGENT_NOT_FOUND', `There is no agent ${agentId}`);
  }
}

/** A toolset id that the administrator did not define (T-11). */
export class UnknownToolset extends ChatDomainError {
  constructor(toolsetId: string) {
    super('UNKNOWN_TOOLSET', `There is no toolset ${toolsetId}`);
  }
}

/**
 * A session cannot be bound to this entity (SE-02): the ref has no kind, the
 * entity does not exist, or the user cannot read it. The message is the same
 * for each, so it does not tell whether the entity exists.
 */
export class UnknownEntity extends ChatDomainError {
  constructor() {
    super(
      'UNKNOWN_ENTITY',
      'entityRef must be the ref of an entity you can read, with its kind',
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

/** The queued message is gone: deleted, or already sent. */
export class QueuedMessageNotFound extends ChatDomainError {
  constructor(queuedId: string) {
    super('QUEUED_MESSAGE_NOT_FOUND', `There is no queued message ${queuedId}`);
  }
}

/** The `Content-Type` of an upload is not one of the image types the chat takes (IN-02). */
export class UnsupportedAttachmentType extends ChatDomainError {
  constructor(mediaType: string) {
    super(
      'UNSUPPORTED_ATTACHMENT_TYPE',
      `The type ${
        mediaType || '(none)'
      } is not supported. Use PNG, JPEG, WebP or GIF.`,
    );
  }
}

/** The upload is larger than `maxBytes` (IN-02). */
export class AttachmentTooLarge extends ChatDomainError {
  constructor(maxBytes: number) {
    super('ATTACHMENT_TOO_LARGE', `An image may be at most ${maxBytes} bytes`);
  }
}

/** The upload is empty, its header does not match its type, or its name is not usable (IN-02). */
export class InvalidAttachment extends ChatDomainError {
  constructor(reason: string) {
    super('INVALID_ATTACHMENT', reason);
  }
}

/** The session has as many images in no message as it may (IN-04). */
export class TooManyPendingAttachments extends ChatDomainError {
  constructor(sessionId: string, max: number) {
    super(
      'TOO_MANY_PENDING_ATTACHMENTS',
      `Session ${sessionId} has ${max} images that are in no message yet`,
    );
  }
}

/** There is no attachment with this id in the session. The caller asked for the image itself. */
export class AttachmentNotFound extends ChatDomainError {
  constructor(attachmentId: string) {
    super('ATTACHMENT_NOT_FOUND', `There is no attachment ${attachmentId}`);
  }
}

/** The attachment is already used by a message or held by a queued message and cannot be deleted. */
export class AttachmentInUse extends ChatDomainError {
  constructor(attachmentId: string) {
    super(
      'ATTACHMENT_IN_USE',
      `Attachment ${attachmentId} is already in use and cannot be deleted`,
    );
  }
}

/**
 * A message names an attachment that is not in its session. The answer is a
 * 400 named `AttachmentNotFound`: the request is wrong, not the path.
 */
export class UnknownAttachment extends ChatDomainError {
  constructor(attachmentId: string) {
    super(
      'UNKNOWN_ATTACHMENT',
      `The message names the attachment ${attachmentId}, which is not in this session`,
    );
  }
}

/** A message has more images than `maxPerMessage` (IN-01). */
export class TooManyAttachments extends ChatDomainError {
  constructor(max: number) {
    super('TOO_MANY_ATTACHMENTS', `A message may have at most ${max} images`);
  }
}

/** A message has more references than `maxPerMessage` (B-04). */
export class TooManyReferences extends ChatDomainError {
  constructor(max: number) {
    super(
      'TOO_MANY_REFERENCES',
      `A message may have at most ${max} references`,
    );
  }
}

/** The message has images, and the model cannot read images (IN-05). */
export class ImagesNotSupported extends ChatDomainError {
  constructor() {
    super('IMAGES_NOT_SUPPORTED', 'The model cannot read images');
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

/** The images of the messages of the run, with this one, are over `maxBytesPerInput` (IN-06). */
export class TooManyImageBytes extends ChatDomainError {
  constructor(runId: string, max: number) {
    super(
      'TOO_MANY_IMAGE_BYTES',
      `The messages of run ${runId} may have ${max} bytes of images in all`,
    );
  }
}

/** The message would have no text and no image (IN-09). */
export class EmptyMessage extends ChatDomainError {
  constructor() {
    super('EMPTY_MESSAGE', 'must have text or at least one image');
  }
}

export class ShareNotFound extends ChatDomainError {
  constructor(shareId: string) {
    super('SHARE_NOT_FOUND', `There is no share ${shareId}`);
  }
}

/** A share request that cannot be made; `message` says which field. */
export class InvalidShare extends ChatDomainError {
  constructor(message: string) {
    super('INVALID_SHARE', message);
  }
}

export class LiveSharingDisabled extends ChatDomainError {
  constructor() {
    super(
      'LIVE_SHARING_DISABLED',
      'The administrator does not allow shares that keep updating',
    );
  }
}

/** A signed-in share cannot be created; `aiChat.sharing.signedInUsers.enabled` is false. */
export class SignedInSharingDisabled extends ChatDomainError {
  constructor() {
    super(
      'SIGNED_IN_SHARING_DISABLED',
      'The administrator does not allow shares with every signed-in user',
    );
  }
}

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

/** The requested model id is not in the agent's allowed model whitelist. */
export class ModelNotAllowed extends ChatDomainError {
  constructor(modelId: string) {
    super(
      'MODEL_NOT_ALLOWED',
      `Model ${modelId} is not allowed for this agent`,
    );
  }
}

/** The selected model does not declare `reasoning: true`. */
export class ReasoningNotSupported extends ChatDomainError {
  constructor(modelId: string) {
    super(
      'REASONING_NOT_SUPPORTED',
      `Model ${modelId} does not support configurable reasoning effort`,
    );
  }
}

/** The session's agent uses an external runtime where local model selection does not apply. */
export class ModelSelectionNotSupported extends ChatDomainError {
  constructor(agentId: string) {
    super(
      'MODEL_SELECTION_NOT_SUPPORTED',
      `Agent ${agentId} uses an external runtime and does not support model or reasoning selection`,
    );
  }
}

/** Delegated runs are disabled or inactive on this backend. */
export class DelegationDisabled extends ChatDomainError {
  constructor() {
    super('DELEGATION_DISABLED', 'Delegated runs are not enabled');
  }
}

/** The session has no execution plan draft with this id. */
export class DelegationDraftNotFound extends ChatDomainError {
  constructor(draftId: string) {
    super('DELEGATION_DRAFT_NOT_FOUND', `There is no draft ${draftId}`);
  }
}

/** The execution plan draft is no longer awaiting confirmation (already decided or expired). */
export class DelegationDraftConflict extends ChatDomainError {
  constructor(message: string) {
    super('DELEGATION_DRAFT_CONFLICT', message);
  }
}

/** Confirming or auto-approving a delegation requires an offline authorization redirect or live IdP bearer token. */
export class DelegationIdpTokenRequired extends ChatDomainError {
  constructor() {
    super(
      'DELEGATION_IDP_TOKEN_REQUIRED',
      'Complete authorization so a delegation credential can be sealed for this workflow',
    );
  }
}

/** A delegated credential attempted to confirm a plan or approve a step. */
export class DelegatedApprovalForbidden extends ChatDomainError {
  constructor() {
    super(
      'DELEGATED_APPROVAL_FORBIDDEN',
      'Delegated credentials cannot confirm plans or approve delegation steps',
    );
  }
}

/**
 * Drafting a delegation plan requires a persisted user message written in the
 * session itself; messages copied in by a fork do not count.
 */
export class DelegationDraftUserMessageMissing extends ChatDomainError {
  constructor(sessionId: string) {
    super(
      'DELEGATION_DRAFT_USER_MESSAGE_MISSING',
      `Session ${sessionId} has no user message of its own to draft a delegation plan from`,
    );
  }
}

/** The drafting model needs information that the user has not given. */
export class DelegationDraftInformationMissing extends ChatDomainError {
  constructor(readonly missing: readonly string[]) {
    super(
      'DELEGATION_DRAFT_INFORMATION_MISSING',
      `The plan needs more information: ${missing.join('; ')}`,
    );
  }
}

/** The input of a workflow step does not match the contract of the workflow. */
export class DelegationDraftInputInvalid extends ChatDomainError {
  constructor(details: string) {
    super(
      'DELEGATION_DRAFT_INPUT_INVALID',
      `The input of a workflow step is not valid: ${details}`,
    );
  }
}

/** The drafting model call exceeded the configured draft timeout. */
export class DelegationDraftTimeout extends ChatDomainError {
  constructor(message = 'Execution plan drafting timed out') {
    super('DELEGATION_DRAFT_TIMEOUT', message);
  }
}

/** The drafting model returned output that could not be parsed as a plan JSON object. */
export class DelegationDraftFormatInvalid extends ChatDomainError {
  constructor(
    message = 'Draft model output is not a valid execution plan JSON object',
  ) {
    super('DELEGATION_DRAFT_FORMAT_INVALID', message);
  }
}

/** The drafted execution plan contained no valid steps after sanitization. */
export class DelegationDraftEmptySteps extends ChatDomainError {
  constructor(
    message = 'Execution plan draft must contain at least one valid step',
  ) {
    super('DELEGATION_DRAFT_EMPTY_STEPS', message);
  }
}

/** A session cannot be deleted while it still has an active delegation workflow. */
export class DelegationAlreadyActive extends ChatDomainError {
  constructor(sessionId: string) {
    super(
      'DELEGATION_ALREADY_ACTIVE',
      `Session ${sessionId} still has an active delegation; stop it before deleting the session`,
    );
  }
}

/** The session has no delegation with this id. */
export class DelegationNotFound extends ChatDomainError {
  constructor(delegationId: string) {
    super('DELEGATION_NOT_FOUND', `There is no delegation ${delegationId}`);
  }
}

/** A drafted step targeted a catalog entity blocked by `aiChat.delegation.denyEntities`. */
export class DelegationEntityDenied extends ChatDomainError {
  constructor(entityRef: string) {
    super(
      'DELEGATION_ENTITY_DENIED',
      `Target entity "${entityRef}" is blocked by delegation policy`,
    );
  }
}

/** OAuth authorization callback state is missing, expired, or does not match the initiating owner. */
export class DelegationOAuthStateInvalid extends ChatDomainError {
  constructor(message = 'Authorization state is invalid or expired') {
    super('DELEGATION_OAUTH_STATE_INVALID', message);
  }
}

/** A Temporal workflow query or update was rejected by the delegation workflow. */
export class DelegationWorkflowError extends ChatDomainError {
  readonly statusCode: number;

  constructor(message: string, statusCode = 409) {
    super('DELEGATION_WORKFLOW_ERROR', message);
    this.statusCode = statusCode;
  }
}
