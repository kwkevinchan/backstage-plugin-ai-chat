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

/** There is no session with this id. */
export class SessionNotFound extends ChatDomainError {
  constructor(sessionId: string) {
    super('SESSION_NOT_FOUND', `There is no session ${sessionId}`, {
      sessionId,
    });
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
      { sessionId },
    );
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

/** The requested model id is not in the agent's allowed model whitelist. */
export class ModelNotAllowed extends ChatDomainError {
  constructor(modelId: string) {
    super(
      'MODEL_NOT_ALLOWED',
      `Model ${modelId} is not allowed for this agent`,
      { modelId },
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
