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
  createExtensionPoint,
  type BackstageCredentials,
} from '@backstage/backend-plugin-api';
import type { RunStatus } from '@kwkevinchan/ai-chat-harness';

/**
 * What a run that was started through {@link AiChatConversations} may not do.
 * It is stored with the run, so a run that waited for an approval in the chat,
 * or is retried there, keeps it. What is left out is not restricted.
 *
 * @public
 */
export interface AiChatRunPolicy {
  /**
   * Only tools that are read-only, keep the data inside and need no approval.
   * The run does not read the page of the user.
   */
  readOnly?: boolean;
  /** `deny`: no long tasks and no delegations. */
  longTasks?: 'allow' | 'deny';
  /** `deny`: the personal memory of the user is not read or written. */
  personalMemory?: 'allow' | 'deny';
  /**
   * The sessions a chain of calls between sessions went through, the session
   * of this run last. The chat does not call back into one of them.
   */
  callChain?: readonly string[];
}

/**
 * Who the call acts for: the verified Backstage credentials of a user. Other
 * kinds of principal are refused.
 *
 * @public
 */
export interface AiChatCaller {
  credentials: BackstageCredentials;
}

/**
 * Where a run stands. It has no reasoning, no tool input and no tool output.
 *
 * @public
 */
export interface AiChatRunSnapshot {
  sessionId: string;
  runId: string;
  status: RunStatus;
  /** The id of the tool whose call has no result yet. */
  currentToolId?: string;
  /** The last text of the answer, once the run has ended. */
  finalText?: string;
  /** The calls the user has to allow or deny in the chat. */
  pendingApprovals: { toolId: string; expiresAt: string }[];
  endReason?: string;
  /** ISO 8601. */
  updatedAt: string;
}

/**
 * What {@link AiChatConversations.start} did with the message.
 *
 * @public
 */
export type AiChatStartResult =
  | { kind: 'started'; snapshot: AiChatRunSnapshot }
  | {
      kind: 'queued';
      sessionId: string;
      queuedId: string;
      activeRunId: string;
    };

/**
 * One session of the caller.
 *
 * @public
 */
export interface AiChatSessionSummary {
  sessionId: string;
  agentId: string;
  /** The title, or else the start of the first message; may be empty. */
  title: string;
  /** Set on a session made through {@link AiChatConversations.start}. */
  origin?: string;
  /** ISO 8601. */
  updatedAt: string;
}

/**
 * The messages of a session: what the user wrote, what the agent answered and
 * the reports that were posted back to the session, such as those of
 * delegations.
 *
 * @public
 */
export interface AiChatSessionTranscript extends AiChatSessionSummary {
  /** The oldest first. `agent` is a report posted back to the session. */
  messages: {
    seq: number;
    role: 'user' | 'assistant' | 'agent';
    text: string;
    createdAt: string;
  }[];
  /** Whether there are older messages. */
  hasMore: boolean;
  /** Pass as `beforeSeq` to read the messages before these. */
  nextBeforeSeq?: number;
  /** Set when a message was cut to `maxChars`. */
  truncated?: boolean;
}

/**
 * One agent of the chat, from the configuration or from a module.
 *
 * @public
 */
export interface AiChatAgentSummary {
  id: string;
  title: string;
  /** Empty when the agent has none. */
  description: string;
  /** Whether an external runtime runs the agent. */
  external: boolean;
  supportsImages: boolean;
}

/**
 * The conversations of the chat, for a backend module that offers them over
 * another interface.
 *
 * A caller reaches only its own sessions, whether they were made here or in
 * the chat page. A session of another user, also a shared one, looks like a
 * session that does not exist.
 *
 * Every run this starts is delegated: it cannot approve a call. A call that
 * needs an approval waits for the user in the chat page.
 *
 * @public
 */
export interface AiChatConversations {
  /** The most recently updated first; 20 by default, at most 100. */
  listSessions(input: {
    caller: AiChatCaller;
    agentId?: string;
    /** Part of the title, in any case. */
    query?: string;
    limit?: number;
  }): Promise<AiChatSessionSummary[]>;

  /**
   * The newest messages before `beforeSeq`: 20 by default, at most 100, and
   * at most `maxChars` characters of text (32000 by default).
   */
  getSession(input: {
    caller: AiChatCaller;
    sessionId: string;
    limit?: number;
    beforeSeq?: number;
    maxChars?: number;
  }): Promise<AiChatSessionTranscript | undefined>;

  getAgent(agentId: string): Promise<AiChatAgentSummary | undefined>;

  /**
   * Sends a message. With `sessionId` it goes on in that session; without, a
   * new session of `agentId` is made, bound to `entityRef`, and it records
   * `origin`. When the session has a run that has not ended, the message is
   * queued (`onBusy: 'queue'`, the default) or refused (`reject`).
   */
  start(input: {
    caller: AiChatCaller;
    /** A short name of the interface the message came through. */
    origin: string;
    agentId?: string;
    sessionId?: string;
    text: string;
    attachments?: { name: string; mediaType: string; bytes: Uint8Array }[];
    entityRef?: string;
    policy?: AiChatRunPolicy;
    onBusy?: 'queue' | 'reject';
  }): Promise<AiChatStartResult>;

  get(input: {
    caller: AiChatCaller;
    sessionId: string;
    runId: string;
    agentId?: string;
  }): Promise<AiChatRunSnapshot | undefined>;

  /**
   * The snapshot of the run, and again each time it changes, until the run
   * ends or `signal` aborts. Yields nothing for a run the caller cannot see.
   */
  follow(
    input: {
      caller: AiChatCaller;
      sessionId: string;
      runId: string;
      agentId?: string;
    },
    signal: AbortSignal,
  ): AsyncIterable<AiChatRunSnapshot>;

  /**
   * Waits until the queued message is sent, and then follows its run. Ends
   * without a snapshot when the message was removed from the queue.
   */
  followQueued(
    input: {
      caller: AiChatCaller;
      sessionId: string;
      queuedId: string;
      agentId?: string;
    },
    signal: AbortSignal,
  ): AsyncIterable<AiChatRunSnapshot>;

  /** Asks the run to stop. `false` when it has ended or cannot be seen. */
  cancel(input: {
    caller: AiChatCaller;
    sessionId: string;
    runId: string;
    agentId?: string;
  }): Promise<boolean>;
}

/**
 * Gives a backend module the {@link AiChatConversations} of the AI chat. Its
 * calls wait until the plugin has started, so a module can keep it from its
 * init and use it later.
 *
 * @public
 */
export interface AiChatConversationsExtensionPoint {
  getConversations(): AiChatConversations;
}

/**
 * The extension point through which a backend module reads and continues the
 * conversations of a user.
 *
 * @public
 */
export const aiChatConversationsExtensionPoint =
  createExtensionPoint<AiChatConversationsExtensionPoint>({
    id: 'ai-chat.conversations',
  });
