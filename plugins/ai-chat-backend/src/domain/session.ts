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

import type { ReasoningEffort } from '@kwkevinchan/ai-chat-harness';
import { NotSessionOwner } from './errors';
import type { Principal } from './principal';

/**
 * A conversation of one owner. The items of the session are in the log (see
 * `ItemLog`); the session keeps what is around them.
 */
export type Session = {
  id: string;
  /** The entity ref of the owner, for example `user:default/jane`. */
  ownerRef: string;
  agentId: string;
  /** Selected model id override for this session, when set. */
  modelId?: string;
  /** Selected reasoning effort for this session, when set. */
  reasoningEffort?: ReasoningEffort;
  title?: string;
  /** The entity the session is about, if any. */
  entityRef?: string;
  /** Ids of the toolsets the owner switched on for this session. */
  enabledToolsets: string[];
  forkedFrom?: { sessionId: string; seq: number };
  /** Highest sequence number copied from the source session on fork. */
  forkedCopiedUpToSeq?: number;
  pinned: boolean;
  /**
   * When true, dispatch tools of sources that allow it are approved as this
   * user without a prompt. Forks do not copy it. Defaults to false.
   */
  autoApproveTasks: boolean;
  /**
   * When true, eligible delegated-run execution plans may bypass manual
   * confirmation when all five auto-approval conditions hold. Forks do not
   * copy it. Defaults to false.
   */
  autoApproveDelegation?: boolean;
  /** The language of the app when the owner last sent a message, when known. */
  language?: string;
  /** Where a session made through `AiChatConversations` came from. */
  origin?: string;
  /** ISO 8601; set when the session is archived. */
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
};

/** What the caller gives to create a session. */
export type NewSession = {
  /** Pre-generated id (used when audit must record the id before writing). */
  id?: string;
  ownerRef: string;
  agentId: string;
  modelId?: string;
  reasoningEffort?: ReasoningEffort;
  title?: string;
  entityRef?: string;
  enabledToolsets?: string[];
  forkedFrom?: { sessionId: string; seq: number };
  forkedCopiedUpToSeq?: number;
  origin?: string;
};

/** The fields of a session the owner can change. */
export type SessionPatch = {
  /** `null` clears the title. */
  title?: string | null;
  pinned?: boolean;
  archived?: boolean;
  enabledToolsets?: string[];
  /** `null` clears the model override back to the agent default. */
  modelId?: string | null;
  /** `null` clears the reasoning effort override back to default. */
  reasoningEffort?: ReasoningEffort | null;
  /** Turns auto approval of eligible task dispatches on or off. */
  autoApproveTasks?: boolean;
  /** Turns auto approval of eligible delegated-run plans on or off. */
  autoApproveDelegation?: boolean;
  /** The language of the app when the owner sent a message. */
  language?: string;
};

/**
 * The owner is the user entity ref stored on the session. A group ref is not
 * the owner.
 */
export function isSessionOwner(
  session: Pick<Session, 'ownerRef'>,
  userRef: string,
): boolean {
  return session.ownerRef === userRef;
}

/** Throws `NotSessionOwner` unless the principal owns the session. */
export function assertOwner(
  session: Pick<Session, 'id' | 'ownerRef'>,
  principal: Pick<Principal, 'userRef'>,
): void {
  if (!isSessionOwner(session, principal.userRef)) {
    throw new NotSessionOwner(session.id);
  }
}
