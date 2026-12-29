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

import type { JsonObject, JsonValue } from '@backstage/types';

/** @public */
export type ChatToolResultStatus =
  | 'ok'
  | 'error'
  | 'timeout'
  | 'denied'
  | 'invalid'
  | 'unknown';

/**
 * Fixed reason code explaining why a tool call received `status: 'denied'`.
 *
 * @public
 */
export type ChatToolDeniedReason =
  | 'policy'
  | 'run_limit'
  | 'step_limit'
  | 'hook'
  | 'user'
  | 'earlier_write_timed_out';

/** @public */
export type ChatPlanItemStatus = 'pending' | 'in_progress' | 'completed';

/** The plan of the agent; an update replaces the whole plan. @public */
export interface ChatPlan {
  items: { text: string; status: ChatPlanItemStatus }[];
}

/**
 * How a message of the user reached the run: written by the user as the first
 * message of the run (`direct`), added to a run that was going on
 * (`inserted`), or sent from the queue when the run before it ended
 * (`queued`). A message with no value is `direct`.
 *
 * @public
 */
export type ChatDelivery = 'direct' | 'inserted' | 'queued';

/**
 * Whether the model read an inserted message: `read`; `pending` (not read
 * yet, and the run goes on); `unread` (the run ended without reading it).
 *
 * @public
 */
export type ChatInsertState = 'read' | 'pending' | 'unread';

/**
 * An image of a message: what the screen needs to draw it. Also returned by
 * `POST /sessions/:id/attachments`. The bytes are read with
 * `GET /sessions/:id/attachments/:attachmentId`.
 *
 * @public
 */
export interface ChatAttachment {
  id: string;
  mediaType: string;
  name: string;
  /** Size in bytes. */
  size: number;
}

/**
 * Marks a `user_message` written when retrying the previous run.
 *
 * @public
 */
export interface ChatUserMessageRetry {
  replacesSeq?: number;
}

/** @public */
export type ChatItemBody =
  | {
      kind: 'user_message';
      text: string;
      /** The images of the message, in the order the user gave them. */
      attachments?: ChatAttachment[];
      page?: ChatPageContext;
      /** The entities and text snippets the user added to the message. */
      references?: ChatMessageReference[];
      delivery?: ChatDelivery;
      /** Set on the copy written by retrying a run. */
      retry?: ChatUserMessageRetry;
      /**
       * Only in the answer of `GET /sessions/:id`, and only on an inserted
       * message.
       */
      insertState?: ChatInsertState;
    }
  | {
      kind: 'agent_message';
      text: string;
      /**
       * The largest `seq` the model had read when it began this answer. An
       * inserted message with a `seq` up to it was read by this answer.
       */
      readUpToSeq?: number;
    }
  | {
      kind: 'tool_call';
      callId: string;
      /** The id of the action in the actions registry. */
      toolId: string;
      /** The exact input that runs when the call is allowed. */
      input: JsonObject;
      schemaHash: string;
      policy: 'allow' | 'ask';
      readOnly: boolean;
      step: number;
      position: number;
      /** See `agent_message`. */
      readUpToSeq?: number;
    }
  | {
      kind: 'approval';
      callId: string;
      decision: 'allow' | 'deny';
      decidedBy: string;
    }
  | { kind: 'tool_started'; callId: string }
  | {
      kind: 'tool_result';
      callId: string;
      status: ChatToolResultStatus;
      deniedReason?: ChatToolDeniedReason;
      output?: JsonValue;
      truncated?: boolean;
      message?: string;
      /**
       * Tells apart the fixed texts of `message`, such as `tool_timeout`, for
       * a client with its own text.
       */
      code?: string;
      /** The values in `message` that go with `code`. */
      params?: Record<string, string | number>;
    }
  | { kind: 'plan_update'; plan: ChatPlan }
  | { kind: 'summary'; coversUpToSeq: number; text: string }
  | {
      /**
       * The reasoning the model server sent in one step, before the text and
       * the calls of that step. Only the owner of the session gets it; it is
       * never sent to the model again.
       */
      kind: 'reasoning';
      text: string;
      /** See `agent_message`. */
      readUpToSeq?: number;
    }
  | { kind: 'note'; text: string };

/** @public */
export type ChatItemKind = ChatItemBody['kind'];

/**
 * One entry of the log of a session. `seq` grows by one with each item of
 * the session. A `summary` item stands for the items up to its
 * `coversUpToSeq` in what the model reads; it is not a message.
 *
 * @public
 */
export type ChatItem = ChatItemBody & {
  sessionId: string;
  seq: number;
  runId?: string;
  createdAt: string;
};

/**
 * One page-context route rule mapping a Backstage path pattern to tools the
 * assistant can call for that page (`aiChat.pageContext.routes`).
 *
 * @public
 */
export interface ChatPageContextRoute {
  /** Path pattern starting with `/` (for example `/acme/deploys/:id`). */
  path: string;
  /** Optional display label; `:param` placeholders are interpolated from matched params. */
  label?: string;
  /** Optional whitelist of query parameter names to include from the page URL. */
  queryParams?: string[];
  /** Tool ids the assistant can call to inspect this page. */
  actions: string[];
}

/** The page the user is on; the model gets it with the message. @public */
export interface ChatPageContext {
  path: string;
  entityRef?: string;
  /** Visible document title of the page the user was viewing, if captured. */
  title?: string;
  /** Structured visible content outline of the page, capped at `MAX_PAGE_SNAPSHOT_LENGTH`. */
  snapshot?: string;
  /** Human-readable page label resolved from a route rule or page context hook. */
  label?: string;
  /** Extracted path parameters and whitelisted query parameters for the page. */
  params?: Record<string, string>;
  /** Server-filtered tool ids available to inspect this page. */
  actions?: string[];
  /** Brief visible alert/error banner summaries captured from the page. */
  alerts?: string[];
  /** Brief visible open dialog/drawer excerpts captured from the page. */
  dialogs?: string[];
  /** Optional untrusted structured data contributed by a page context hook. */
  data?: JsonValue;
}

/**
 * A reference the user adds to a message (B-04): an entity of the catalog,
 * which the backend reads with the credentials of the user, or a text
 * snippet with the title and the link of where it is from. The link is an
 * `http:` or `https:` URL or a path (`isReferenceUrl`).
 *
 * @public
 */
export type ChatReferenceInput =
  | { kind: 'entity'; entityRef: string }
  | { kind: 'text'; text: string; title?: string; url?: string };

/** What the backend read of an entity that a message refers to. @public */
export interface ChatReferencedEntity {
  kind: string;
  namespace: string;
  name: string;
  title?: string;
  description?: string;
  type?: string;
  lifecycle?: string;
  owner?: string;
  system?: string;
  tags?: string[];
}

/**
 * A reference as the message keeps it. An entity is `readable: false` when
 * it does not exist, the user could not read it, or the catalog did not
 * answer: the model gets none of its details then.
 *
 * @public
 */
export type ChatMessageReference =
  | {
      kind: 'entity';
      /** In the form `kind:namespace/name`, in lower case. */
      entityRef: string;
      readable: true;
      entity: ChatReferencedEntity;
    }
  | { kind: 'entity'; entityRef: string; readable: false }
  | { kind: 'text'; text: string; title?: string; url?: string };

/**
 * The `errorText` of the `tool-output-error` part for a call whose result is
 * not known: the tool may have run, but its result was lost. The stream sends
 * it for a result with status `unknown`, and the screen shows "result unknown"
 * for it, live and after a reload.
 *
 * @public
 */
export const TOOL_RESULT_NOT_KNOWN = 'The result of the call is not known.';
