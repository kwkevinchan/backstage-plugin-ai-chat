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

import type { Plan } from './plan';

/** @public */
export type JsonPrimitive = string | number | boolean | null;

/** @public */
export type JsonObject = { [key: string]: JsonValue };

/** @public */
export type JsonArray = JsonValue[];

/** @public */
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;

/** Whether `value` is an object with keys: not null and not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The status of a tool result.
 *
 * - `ok`, `error`, `timeout`: the tool ran.
 * - `denied`: the user refused the call, or the policy forbids it.
 * - `invalid`: the input did not match the schema of the tool; the call never
 *   reached the tool.
 * - `unknown`: the tool may have run, but the result was lost (see
 *   `tool_started`); it is not run again.
 *
 * @public
 */
export type ToolResultStatus =
  | 'ok'
  | 'error'
  | 'timeout'
  | 'denied'
  | 'invalid'
  | 'unknown';

/**
 * The page the user was on when they sent a message (B-01): the path, and the
 * entity when the page is the page of one.
 *
 * @public
 */
export type PageContext = {
  path: string;
  entityRef?: string;
  /** Visible document title of the page the user was viewing, if captured. */
  title?: string;
  /** Structured visible content outline of the page, treated as untrusted data. */
  snapshot?: string;
  /** Optional human-readable label for the page (from a route rule or hook). */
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
};

/**
 * What the host read of an entity of the catalog that a message refers to
 * (B-04), with the credentials of the user, when the message was received.
 *
 * @public
 */
export type ReferencedEntity = {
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
};

/**
 * Something the user added to a message for the model to read (B-04): an
 * entity of the catalog or a text snippet. An entity is `readable: false`
 * when the host could not read it as the user; the model then gets only its
 * ref. The host reads the entity once, before it writes the message, and
 * the model input is built from what is stored here (D-18).
 *
 * @public
 */
export type MessageReference =
  | {
      kind: 'entity';
      entityRef: string;
      readable: true;
      entity: ReferencedEntity;
    }
  | { kind: 'entity'; entityRef: string; readable: false }
  | { kind: 'text'; text: string; title?: string; url?: string };

/**
 * How a message of the user reached the log (IN-17).
 *
 * - `direct`: the user sent it to start a run.
 * - `inserted`: the user sent it while a run was running; the run reads it at
 *   its next model call.
 * - `queued`: it waited in the queue and the host started a run with it.
 *
 * A message with no `delivery` (a record of P1) is `direct`.
 *
 * @public
 */
export type Delivery = 'direct' | 'inserted' | 'queued';

/**
 * An image attached to a message of the user (IN-01): the id of the
 * attachment the host stores, with what the log and the model input need to
 * show it without reading the bytes. `name` is only a label.
 *
 * @public
 */
export type AttachmentRef = {
  id: string;
  mediaType: string;
  name: string;
  /** The size in bytes; the budget of image bytes (IN-06) counts it. */
  size: number;
};

/**
 * Marks a `user_message` written when retrying the previous run.
 * `replacesSeq` is the `seq` of the previous run's final `agent_message`,
 * when that run produced one.
 *
 * @public
 */
export type UserMessageRetry = {
  replacesSeq?: number;
};

/** @public */
export type UserMessageBody = {
  kind: 'user_message';
  text: string;
  /** Where the user was. The model gets it before the text. */
  page?: PageContext;
  /** The model gets them after the page, before the text. */
  references?: MessageReference[];
  /** The images of the message, in the order the user gave them. */
  attachments?: AttachmentRef[];
  delivery?: Delivery;
  retry?: UserMessageRetry;
};

/**
 * The text of the model in one step. It is written in the same append as the
 * `tool_call` items of that step, text first (after the `reasoning` of the
 * step, if there is one), so an `agent_message` that is
 * the last conversation item has no call after it.
 *
 * `readUpToSeq` is the largest `seq` the log had when the loop read it for the
 * model call that wrote this item. It does not count the summary the same
 * call may write before the model runs: a message inserted while that summary
 * was made has a smaller `seq` than the summary and was not read. An item with
 * no `readUpToSeq` (a record of P1) counts as having read up to its own `seq`.
 *
 * @public
 */
export type AgentMessageBody = {
  kind: 'agent_message';
  text: string;
  readUpToSeq?: number;
};

/**
 * A request of the model to run a tool. `step` is the number of the step of
 * the run that produced it, `position` the order inside that step. The items
 * of one step are written in one append, after the `agent_message` of that
 * step if there is one.
 *
 * `callId` is unique in the session. The loop generates it with its
 * `IdGenerator` port (the host only supplies the implementation); it is not
 * the id the model gave, which `callModel` maps to it. The log
 * refuses a second call with the same id (see {@link dedupeKeyOf}), so an
 * approval or a result always belongs to exactly one call.
 *
 * @public
 */
export type ToolCallBody = {
  kind: 'tool_call';
  callId: string;
  toolId: string;
  input: JsonObject;
  schemaHash: string;
  policy: 'allow' | 'ask';
  readOnly: boolean;
  step: number;
  position: number;
  /** See {@link AgentMessageBody}. */
  readUpToSeq?: number;
  /**
   * Opaque provider payload of the call, such as a thought signature. Same
   * rules as `ReasoningBody.providerMetadata`: never inspected, sent back only
   * in the same turn, never sent to the browser.
   */
  providerMetadata?: JsonObject;
};

/** The decision of the user about one call that needs approval. @public */
export type ApprovalBody = {
  kind: 'approval';
  callId: string;
  decision: 'allow' | 'deny';
  decidedBy: string;
  /**
   * Optional sanitized page snapshot captured when the user approved a
   * `read_current_page` call, bound strictly to this `callId`.
   */
  page?: PageContext;
};

/**
 * Written before a tool that is not read-only runs. A call with this item and
 * no result is never run again (D-25).
 *
 * @public
 */
export type ToolStartedBody = { kind: 'tool_started'; callId: string };

/**
 * Why a call got a `denied` result: the policy, the calls the run may make,
 * the calls of one step, a `beforeToolCall` hook, the user, or a change
 * before it in the step that went over its time.
 *
 * @public
 */
export type ToolDeniedReason =
  | 'policy'
  | 'run_limit'
  | 'step_limit'
  | 'hook'
  | 'user'
  | 'earlier_write_timed_out';

/** The values in the message of a tool result, by name. @public */
export type ToolResultParams = Record<string, string | number>;

/** @public */
export type ToolResultBody = {
  kind: 'tool_result';
  callId: string;
  status: ToolResultStatus;
  /** Fixed reason code when `status` is `denied`. Never carries user text. */
  deniedReason?: ToolDeniedReason;
  output?: JsonValue;
  truncated?: boolean;
  message?: string;
  /** Tells apart the fixed texts of `message`, for a client with its own text. */
  code?: string;
  /** The values in `message` that go with `code`. */
  params?: ToolResultParams;
};

/** @public */
export type PlanUpdateBody = { kind: 'plan_update'; plan: Plan };

/**
 * A summary of the items up to and including `coversUpToSeq`. It changes what
 * is sent to the model, never the log.
 *
 * @public
 */
export type SummaryBody = {
  kind: 'summary';
  coversUpToSeq: number;
  text: string;
};

/**
 * What the model server sent as the reasoning of the model in one step, for
 * the reader of the session (D-33). Across turns, in a summary, and in
 * sharing it is not sent to the model. Inside the consecutive tool-call
 * loop of the same turn it is sent back unchanged, with `providerMetadata`
 * when the server gave an opaque signature (Anthropic Extended Thinking,
 * Gemini Thinking). It is written in the same append as the `agent_message`
 * and the `tool_call` items of that step, before them, with the same
 * `readUpToSeq`; a step with neither text nor calls writes none.
 *
 * @public
 */
export type ReasoningBody = {
  kind: 'reasoning';
  text: string;
  /** See {@link AgentMessageBody}. */
  readUpToSeq?: number;
  /**
   * Opaque provider payload (JSON-serialisable). Never inspected: stored and
   * sent back only in the same turn. Never sent to the browser.
   */
  providerMetadata?: JsonObject;
};

/** A remark for the reader of the session. It is not sent to the model. @public */
export type NoteBody = { kind: 'note'; text: string };

/**
 * What an item says. The log of a session is a sequence of items; an item is
 * never changed after it is written (D-17).
 *
 * @public
 */
export type ItemBody =
  | UserMessageBody
  | AgentMessageBody
  | ToolCallBody
  | ApprovalBody
  | ToolStartedBody
  | ToolResultBody
  | PlanUpdateBody
  | SummaryBody
  | ReasoningBody
  | NoteBody;

/** @public */
export type ItemKind = ItemBody['kind'];

/** @public */
export type Item = ItemBody & {
  sessionId: string;
  /** Starts at 1 in every session and grows by one for each item. */
  seq: number;
  runId?: string;
  /** ISO 8601. */
  createdAt: string;
};

/** @public */
export type ToolCallItem = Item & ToolCallBody;

/** @public */
export type ToolResultItem = Item & ToolResultBody;

/** @public */
export type PlanUpdateItem = Item & PlanUpdateBody;

/**
 * The key that makes a write happen once: the kind plus the call id, for the
 * items that may be written only once per call (T-07, D-25). The log rejects a
 * second item with the same key, so a call id is never reused. Other items
 * have no key.
 *
 * @public
 */
export function dedupeKeyOf(body: ItemBody): string | undefined {
  switch (body.kind) {
    case 'tool_call':
    case 'approval':
    case 'tool_started':
    case 'tool_result':
      return `${body.kind}:${body.callId}`;
    default:
      return undefined;
  }
}
