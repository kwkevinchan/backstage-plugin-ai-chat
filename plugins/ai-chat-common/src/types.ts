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

import type { PortalSummary } from './portal';
import type { JsonObject, JsonValue } from '@backstage/types';
import type { AsyncTaskSnapshot } from './asyncTask';

/**
 * Where a run is in its life. A run that has not ended is `running` or
 * `waiting_approval`.
 *
 * @public
 */
export type ChatRunStatus =
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

/**
 * Reasoning effort level requested for models that support configurable
 * reasoning (`reasoning: true`).
 *
 * @public
 */
export type ChatReasoningEffort = 'low' | 'medium' | 'high';

/** A session: one conversation of one owner. @public */
export interface ChatSession {
  id: string;
  ownerRef: string;
  agentId: string;
  /** Selected model id for this session, when overridden from the agent default. */
  modelId?: string;
  /** Selected reasoning effort for this session, when set. */
  reasoningEffort?: ChatReasoningEffort;
  title?: string;
  /**
   * Truncated opening of the first user message, present in list responses
   * while `title` has not been set yet.
   */
  previewTitle?: string;
  /**
   * The entity the session is bound to (`kind:namespace/name`, lower case):
   * the one it was created with, or the entity of the page of its first
   * message. It does not change.
   */
  entityRef?: string;
  /** The ids of the toolsets that are switched on in this session. */
  enabledToolsets: string[];
  pinned: boolean;
  /**
   * When true, eligible async task dispatches are approved as the owner
   * without a prompt. Absent means false. Forked sessions start false.
   */
  autoApproveTasks?: boolean;
  /**
   * When true, eligible delegated-run plans may bypass the confirmation card
   * if all five auto-approval conditions hold. Absent means false. Forked
   * sessions start false.
   */
  autoApproveDelegation?: boolean;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Set when a run of the session has not ended: the loop is working, or it
   * waits for an approval. Absent when there is no such run.
   */
  activity?: 'running' | 'waiting_approval';
}

/**
 * What a run has used so far. The tokens are what the model server reported,
 * the summaries of the run included; they are absent while no call of the
 * run has reported them.
 *
 * @public
 */
export interface ChatRunUsage {
  steps: number;
  toolCalls: number;
  /** Working time, without the time spent waiting for an approval. */
  elapsedSeconds: number;
  inputTokens?: number;
  /** Input tokens of the last conversation step model call (single-step context occupancy). */
  lastInputTokens?: number;
  outputTokens?: number;
}

/** A run: one pass of the agent loop over a message of the user. @public */
export interface ChatRun {
  id: string;
  sessionId: string;
  /** The model id used by this run, when recorded. */
  modelId?: string;
  status: ChatRunStatus;
  cancelRequested: boolean;
  /**
   * Why the run ended, for a run that ended. A cut-off answer that was kept
   * is `output_limit` or `content_filter`. A failed model call is
   * `model_<reason>` (`model_timeout`, `model_rate_limited`, and the other
   * fixed reasons). `timeout` is the run's working time, not the model.
   */
  endReason?: string;
  startedAt: string;
  endedAt?: string;
  /** Only for the owner of the session; a sharee gets no usage. */
  usage?: ChatRunUsage;
}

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
 * A starter prompt card shown on the empty chat screen (`aiChat.quickPrompts`).
 *
 * @public
 */
export interface ChatQuickPrompt {
  /** Short title shown on the card. */
  title: string;
  /** Brief description shown under the title. */
  description: string;
  /** Prompt text sent when the user selects the card. */
  prompt: string;
  /** Optional category used to group cards on the empty chat screen. */
  category?: string;
}

/**
 * Sanitized metadata for a configured or module-registered model exposed by
 * `GET /input-config`. Never includes provider credentials or endpoints.
 *
 * @public
 */
export interface ChatModelInfo {
  /** Model id (`default` for `aiChat.llm`, or a key of `aiChat.models`). */
  id: string;
  /** Optional display title shown in the model selector. */
  title?: string;
  /** Whether this model reads image attachments. */
  images: boolean;
  /** Whether this model supports configurable reasoning effort levels. */
  reasoning: boolean;
  /** Optional model context window in tokens (for display and context gauge). */
  contextWindow?: number;
}

/**
 * Per-agent model availability exposed by `GET /input-config`.
 *
 * @public
 */
export interface ChatAgentModels {
  /** Default model id used by the agent when the user has not switched. */
  defaultModelId: string;
  /** Whitelisted model ids users may switch to in this agent's conversations. */
  allowedModelIds: string[];
  /** True when the agent runs on an external AgentRuntime (local model selector hidden). */
  externalRuntime?: boolean;
}

/**
 * The answer of `GET /input-config`: what a message may carry, so the screen
 * checks an image before it uploads it, plus optional starter quick prompts
 * and sanitized model availability.
 *
 * @public
 */
export interface ChatInputConfig {
  images: {
    /** Whether the model reads images. The screen shows no attach button when it does not. */
    enabled: boolean;
    /** The media types the upload takes. */
    mediaTypes: string[];
    /** Most images in one message. */
    maxPerMessage: number;
    /** Largest image, in bytes. */
    maxBytes: number;
    /** Most image bytes in the messages of one run. */
    maxBytesPerInput: number;
    /** Most images of a session that are in no message yet. */
    maxPendingPerSession: number;
  };
  /** Most messages inserted into one run. */
  insertMaxPerRun: number;
  /** Most messages in the queue of one session. */
  queueMaxMessages: number;
  /** The limits on the references of a message (B-04). */
  references: {
    /** Most references in one message; images do not count. */
    maxPerMessage: number;
    /** Most characters of the text of one text snippet. */
    maxTextLength: number;
  };
  /** Starter prompt cards configured via `aiChat.quickPrompts`. */
  quickPrompts?: ChatQuickPrompt[];
  /** Context window budget configured via `aiChat.context.tokenBudget`. */
  context?: {
    /** Estimated model context token budget (`aiChat.context.tokenBudget`). */
    tokenBudget: number;
  };
  /** Sanitized model list available across configured agents. */
  models?: ChatModelInfo[];
  /** Per-agent default and whitelisted models, keyed by agent id. */
  agentModels?: Record<string, ChatAgentModels>;
  /** Default agent id used for new sessions (`default`). */
  defaultAgentId?: string;
  /** Current page snapshot capture settings (`aiChat.input.pageSnapshot`). */
  pageSnapshot?: {
    /** Whether the frontend captures and sends visible page snapshots (default `true`). */
    enabled: boolean;
    /** Maximum characters captured per page snapshot (default `6000`, max `8000`). */
    maxChars: number;
  };
  /** Configured and built-in page context route rules (`aiChat.pageContext.routes`). */
  pageContext?: {
    routes: ChatPageContextRoute[];
  };
  /** Whether delegated runs (Temporal delegation workflows) are active on this backend. */
  delegation?: {
    enabled: boolean;
    /** Whether offline OAuth redirect is enabled before starting a delegation. */
    offlineAuthEnabled?: boolean;
    /** Optional Temporal UI base URL for linking to workflow executions. */
    workflowUiBaseUrl?: string;
  };
  /** Whether the backend exchanges an identity-provider token. Off when absent. */
  tokenExchange?: { enabled: boolean };
  /** True when at least one async task source allows auto approval. */
  allowAutoApproveTasks?: boolean;
  /** Sources that offer a direct-start button. Absent when none do. */
  directStarts?: ChatDirectStart[];
  /** Whether the optional personal memories module (`/memories`) is installed. */
  memories?: { enabled: boolean };
  /**
   * Sharing options the screen may offer. Absent while loading or when talking
   * to a backend that does not send this field: treat as every option off.
   */
  sharing?: {
    /** Whether a share may target every signed-in user. */
    signedInUsers: boolean;
  };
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

/** The answer of `GET /sessions`. @public */
export interface ChatSessionList {
  items: ChatSession[];
  /**
   * Opaque text to send as `cursor` to get the page after this one. Absent on
   * the last page. A page can have fewer items than `limit` and still have a
   * `nextCursor`, so go on until it is absent.
   */
  nextCursor?: string;
}

/**
 * Present on `GET /sessions/:id` when the caller reads someone else's session
 * through a share (SH-12). Absent for the owner.
 *
 * @public
 */
export interface ChatSharedView {
  /** `snapshot` when frozen at a point in time (including an expired live share), `live` when following new items. */
  mode: ChatShareMode;
  /** When `mode` is `snapshot`: the timestamp of the snapshot or expiry, ISO 8601. */
  snapshotAt?: string;
  /** When `mode` is `live`: when the live share expires, ISO 8601. */
  expiresAt?: string;
}

/**
 * The answer of `GET /sessions/:id`.
 *
 * @public
 */
export interface ChatSessionDetail {
  session: ChatSession;
  /** The run that has not ended, if there is one. */
  run?: ChatRun;
  /**
   * Every run of the session with its usage, the oldest first. Only for the
   * owner; absent for a sharee. Not limited by `afterSeq`.
   */
  runs?: ChatRun[];
  items: ChatItem[];
  /**
   * The ids of the tool calls that wait for a decision of the user. Not
   * limited by `afterSeq`. Empty unless the run waits for an approval.
   */
  awaitingDecision: string[];
  /**
   * The run waits for an approval and no call is left to decide: the loop did
   * not start after the last decision. `POST /sessions/:id/resume` carries it
   * on.
   */
  resumable: boolean;
  /** The messages that wait for the run to end, and whether the queue waits for the user. */
  queue: ChatQueue;
  /** Present when the caller is a sharee rather than the owner (SH-12). */
  shared?: ChatSharedView;
}

/**
 * A session that the retention removed and the backend kept, read-only
 * (SE-07), in the list of its owner.
 *
 * @public
 */
export interface ChatExpiredSessionSummary {
  /** The id the session had. */
  id: string;
  agentId: string;
  title?: string;
  entityRef?: string;
  createdAt: string;
  /** The last change of the session before it expired. */
  updatedAt: string;
  /** ISO 8601; when the retention removed it. */
  expiredAt: string;
}

/** The answer of `GET /expired-sessions`. @public */
export interface ChatExpiredSessionList {
  /**
   * The backend keeps expired sessions (`aiChat.retention.expired.store` is
   * not `none`). When false, `items` is empty.
   */
  enabled: boolean;
  /** The most recently removed first. */
  items: ChatExpiredSessionSummary[];
  /**
   * Opaque text to send as `cursor` to get the page after this one. Absent on
   * the last page; see `ChatSessionList.nextCursor`.
   */
  nextCursor?: string;
}

/**
 * The answer of `GET /expired-sessions/:id`: the session as it was when the
 * retention removed it. Only its owner reads it. Nothing can be sent to it;
 * `POST /expired-sessions/:id/fork` copies it into a new session. The bytes
 * of its images are not kept.
 *
 * @public
 */
export interface ChatExpiredSession {
  session: ChatSession;
  /** ISO 8601; when the retention removed it. */
  expiredAt: string;
  /** Every run of the session with its usage, the oldest first. */
  runs: ChatRun[];
  items: ChatItem[];
  /** The messages that were still queued. */
  queue: ChatQueuedMessage[];
}

/** A message that waits for the run of the session to end. @public */
export interface ChatQueuedMessage {
  id: string;
  /** From 1, in the order the messages are sent. */
  position: number;
  text: string;
  /** The images of the message; the queue holds them until it is sent. */
  attachments?: ChatAttachment[];
  page?: ChatPageContext;
  /** The references, as read when the message was queued or last changed. */
  references?: ChatMessageReference[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The queue of a session. It is `paused` when no run goes on and the queue is
 * not empty: nothing is sent until the user continues it.
 *
 * @public
 */
export interface ChatQueue {
  items: ChatQueuedMessage[];
  paused: boolean;
}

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
 * `snapshot`: the sharee sees the session up to the moment of the share, or
 * of the last refresh. `live`: the sharee sees what comes next too, until the
 * share expires.
 *
 * @public
 */
export type ChatShareMode = 'snapshot' | 'live';

/**
 * Who a share is for: a named user or group, or every signed-in user.
 *
 * @public
 */
export type ChatShareAudience = 'subject' | 'signed-in';

/**
 * A read-only share of a session, as its owner sees it.
 *
 * @public
 */
export interface ChatShare {
  id: string;
  audience: ChatShareAudience;
  /**
   * `user:<namespace>/<name>` or `group:<namespace>/<name>`. Present when
   * `audience` is `subject`.
   */
  subjectRef?: string;
  mode: ChatShareMode;
  /** Snapshot: the last `seq` the sharee sees. */
  upToSeq?: number;
  /**
   * The last `seq` whose tool output the sharee sees; past it a tool result
   * is a status only. `0` hides every output; absent shows every output in
   * the range.
   */
  outputsUpToSeq?: number;
  /** Live: when the share stops updating (ISO 8601). */
  expiresAt?: string;
  /** Live and past `expiresAt`: the sharee sees the session as it was then. */
  expired: boolean;
  createdBy: string;
  createdAt: string;
}

/** The answer of `GET /sessions/:id/shares`: the shares that are not cancelled, oldest first. @public */
export interface ChatShareList {
  items: ChatShare[];
}

/**
 * One user or group the caller may share a session with.
 *
 * @public
 */
export interface ChatShareRecipient {
  /** `user:<namespace>/<name>` or `group:<namespace>/<name>`, lower case. */
  subjectRef: string;
  /**
   * `spec.profile.displayName`, then `metadata.title`, then `metadata.name`.
   * Never an email address.
   */
  title: string;
  /** Kind of the subject, as the catalog stores it. */
  kind: string;
  /**
   * Present when the subject was found as an owner of another entity.
   * The share stores `subjectRef` only; a later change of owner does not
   * move an existing share.
   */
  via?: {
    /** Lower case `kind:namespace/name` of the entity that was searched. */
    entityRef: string;
    /** Display name, then title, then name of that entity. */
    title: string;
    /** Kind of that entity, as the catalog stores it. */
    kind: string;
  };
}

/**
 * The answer of `GET /share-recipients`.
 *
 * @public
 */
export interface ChatShareRecipientList {
  items: ChatShareRecipient[];
  /**
   * True when the catalog has more matches than this response. The page
   * itself holds at most 20 catalog entities.
   */
  truncated: boolean;
}

/**
 * The body of `POST /sessions/:id/shares`.
 *
 * @public
 */
export interface CreateChatShareRequest {
  /** `subject` by default. */
  audience?: ChatShareAudience;
  /**
   * Required when `audience` is `subject`. Must be omitted when `audience` is
   * `signed-in`.
   */
  subjectRef?: string;
  /**
   * Optional entity ref (`kind:namespace/name`) used only to check that this
   * entity is a configured recipient kind and that its `ownedBy` relation
   * points at `subjectRef`. Not stored. Must be omitted when `audience` is
   * `signed-in`.
   */
  viaRef?: string;
  /** `snapshot` by default. */
  mode?: ChatShareMode;
  /** True by default. False: the sharee sees no tool output. */
  includeToolOutputs?: boolean;
  /** Live only. True: tool output written after the share is shown too. */
  includeLaterToolOutputs?: boolean;
  /** Live only: hours until the share expires. The default and the maximum are set by the administrator. */
  hours?: number;
}

/**
 * The body of `PATCH /sessions/:id/shares/:shareId`. At least one field.
 *
 * @public
 */
export interface UpdateChatShareRequest {
  /** Snapshot only: the sharee sees the session up to now. */
  refresh?: true;
  includeToolOutputs?: boolean;
  /** Live only. */
  includeLaterToolOutputs?: boolean;
  /** Live only: the share expires this many hours from now. */
  hours?: number;
}

/** The body of `POST /sessions`. @public */
export interface CreateChatSessionRequest {
  agentId?: string;
  modelId?: string;
  reasoningEffort?: ChatReasoningEffort;
  title?: string;
  entityRef?: string;
  enabledToolsets?: string[];
}

/** The body of `PATCH /sessions/:id`. `null` clears title, modelId, or reasoningEffort. @public */
export interface UpdateChatSessionRequest {
  title?: string | null;
  pinned?: boolean;
  archived?: boolean;
  enabledToolsets?: string[];
  modelId?: string | null;
  reasoningEffort?: ChatReasoningEffort | null;
  /** Turns auto approval of eligible task dispatches on or off. */
  autoApproveTasks?: boolean;
  /** Turns auto approval of eligible delegated-run plans on or off. */
  autoApproveDelegation?: boolean;
}

/** The body of `POST /sessions/:id/async-tasks`. @public */
export interface StartAsyncTaskRequest {
  sourceId: string;
  input: JsonObject;
}

/** The answer of `POST /sessions/:id/async-tasks`. @public */
export interface StartAsyncTaskResponse {
  callId: string;
  runId: string;
  task?: AsyncTaskSnapshot;
  error?: string;
}

/** The body of `POST /sessions/:id/runs`. @public */
export interface SendChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
  /** Optional model id override; must be allowed for the session's agent. */
  modelId?: string;
  /** Optional reasoning effort for models declaring `reasoning: true`. */
  reasoningEffort?: ChatReasoningEffort;
  /**
   * What the portal has, for the `describe_portal` tool of this run. It is
   * not stored.
   */
  portal?: PortalSummary;
}

/** One source the user can start from a button next to the composer. @public */
export interface ChatDirectStart {
  sourceId: string;
  title: string;
  /** JSON schema of the form. The client does not run schema code. */
  inputSchema: JsonObject;
}

/** The body of `POST /sessions/:id/runs/:runId/messages`. @public */
export interface InsertChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
  /**
   * What the portal has. It is not stored: the run that is running keeps what
   * it started with.
   */
  portal?: PortalSummary;
}

/** The body of `POST /sessions/:id/queue`. @public */
export interface QueueChatMessageRequest {
  text: string;
  /** Ids of uploaded images of this session. */
  attachmentIds?: string[];
  page?: ChatPageContext;
  /** At most `references.maxPerMessage` of `GET /input-config`. */
  references?: ChatReferenceInput[];
}

/** The body of `PATCH /sessions/:id/queue/:queuedId`. `null` as the page removes it. @public */
export interface UpdateQueuedMessageRequest {
  text?: string;
  /** The ids of all the images the message keeps. */
  attachmentIds?: string[];
  page?: ChatPageContext | null;
  /** All the references the message keeps; `[]` removes them. */
  references?: ChatReferenceInput[];
}

/** The body of `PUT /sessions/:id/queue/order`: every id of the queue, in the new order. @public */
export interface ReorderQueueRequest {
  ids: string[];
}

/** The body of `POST /sessions/:id/queue/:queuedId/insert`. @public */
export interface InsertQueuedMessageRequest {
  runId: string;
}

/** The body of `POST /sessions/:id/tool-calls/:callId/decision`. @public */
export interface DecideToolCallRequest {
  approved: boolean;
  page?: ChatPageContext;
}

/** The body of `POST /sessions/:id/resume`. @public */
export interface ResumeChatRunRequest {
  page?: ChatPageContext;
}

/**
 * The JSON answer of the decision route, when the response is not a stream:
 * other calls still wait for a decision, or another request carries the run
 * on. `approved` is the decision that stands; for a call that had been
 * decided already, that is the earlier decision, not the one of the request.
 *
 * @public
 */
export interface ChatDecisionResponse {
  approved: boolean;
}

/** A toolset the user can switch on or off in a session. @public */
export interface ChatToolset {
  id: string;
  title?: string;
  /** Whether a new session has it switched on. */
  default: boolean;
  /** Whether its tools send data out of the organization. */
  egress: boolean;
}

/** A tool that a session offers to the model, as the screen shows a call. @public */
export interface ChatTool {
  /** The id of the action in the actions registry; the name of a call. */
  id: string;
  title?: string;
  /** What the tool does. */
  description: string;
  /** One-line summary of what the tool does, when available from a trusted source. */
  summary?: string;
  /** Whether the tool only reads. Any other tool asks for approval. */
  readOnly: boolean;
  /** Whether the tool is loaded on demand from the tool directory rather than sent upfront. */
  onDemand?: boolean;
}

/** The answer of `GET /sessions/:id/tools`. @public */
export interface ChatToolList {
  items: ChatTool[];
  /** True when the session's agent delegates execution to an external runtime. */
  externalRuntime?: boolean;
}

/**
 * A message of a model input, in the shape of the chat completion APIs: a
 * `tool` message answers the call `callId` of the `assistant` message before
 * it. The images are named, not sent: `attachmentId` is an image of the
 * session.
 *
 * @public
 */
export type ChatModelMessage =
  | {
      role: 'user';
      content: string;
      images?: { attachmentId: string; mediaType: string; name: string }[];
    }
  | {
      role: 'assistant';
      content: string;
      toolCalls: { callId: string; toolId: string; input: JsonObject }[];
    }
  | { role: 'tool'; callId: string; content: string };

/**
 * What the model got in one step of a run (D-34), made again from the log and
 * the record of the step.
 *
 * - The system prompt of the agent is not given (H-10): `systemPromptChars`
 *   is its length, with the notice about tool output. It is not the skills
 *   list.
 * - `instructions` are what the loop added (the list of skills, the note to
 *   plan first). The skills list is part of the system prefix the model saw.
 *   The note to plan first is not: it is in the last message, with `context`.
 * - `context` is the text of the context providers. The model saw it in that
 *   trailing message, not in the system prompt. `messages` includes the
 *   trailing message when this step had one.
 * - `tools` are the tools the model was offered.
 * - `summarized`: the first message is a summary. `trimmed`: older steps
 *   (`earlier`) or steps of this answer (`steps`) were left out.
 *   `shortenedOutputs`: the outputs that became one line. `imagesLeftOut`:
 *   the messages whose images were left out. `images`: whether the model
 *   reads images; when false, each image is a line that says it was not
 *   sent.
 *
 * @public
 */
export interface ChatStepModelInput {
  step: number;
  createdAt: string;
  systemPromptChars: number;
  instructions: string[];
  context?: string;
  tools: { id: string; description: string; inputSchema: JsonObject }[];
  messages: ChatModelMessage[];
  summarized: boolean;
  trimmed: { earlier: boolean; steps: boolean };
  shortenedOutputs: number;
  imagesLeftOut: number;
  images: boolean;
}

/** The answer of `GET /sessions/:id/runs/:runId/model-inputs`. @public */
export interface ChatModelInputList {
  steps: ChatStepModelInput[];
}

/** The answer of `GET /toolsets`. @public */
export interface ChatToolsetList {
  items: ChatToolset[];
}

/**
 * The data of the `data-run` part of the response stream (transient): the
 * state of the run at that point of the stream. It comes before the end of the
 * stream (`finish`, `error` or `abort`), so a client that stops reading at an
 * `error` has it already.
 *
 * @public
 */
export interface ChatRunData {
  runId: string;
  status: ChatRunStatus;
  /**
   * Set when the run ended with a reason, including a failure
   * (`model_<reason>` or `error`) and a cut-off answer (`output_limit`,
   * `content_filter`).
   */
  endReason?: string;
}

/**
 * The data of the `data-item` part of the response stream (transient): an
 * item was written to the log. A client that follows a stream keeps the
 * highest `seq`.
 *
 * @public
 */
export interface ChatItemData {
  seq: number;
  kind: ChatItemKind;
}

/**
 * The data of the `data-notice` part of the response stream (transient): a
 * short note for the screen. `code` is for a client that translates the text.
 *
 * - `summarizing`: the older part of the conversation is being summarized.
 * - `context_trimmed`: older content was left out of what the model reads.
 *   Sent at most once in a stream.
 *
 * @public
 */
export interface ChatNoticeData {
  code: 'summarizing' | 'context_trimmed';
  text: string;
}

/**
 * The data of the `data-inserted` part of the response stream: the model read
 * a message that was inserted into the run. The part comes before the step
 * that read it, and goes into the message. It has the id `inserted-<seq>`, so
 * a client that gets it twice keeps one.
 *
 * @public
 */
export interface ChatInsertedData {
  seq: number;
  text: string;
  attachments?: ChatAttachment[];
  page?: ChatPageContext;
  references?: ChatMessageReference[];
}

/** Why a queue does not send its next message by itself. @public */
export type ChatQueuePausedReason =
  | 'run_not_completed'
  | 'credentials'
  | 'shutting_down';

/**
 * The data of the `data-queue` part of the response stream (transient): the
 * queue when the run ended. It comes before `data-run`.
 *
 * - `nextRunId`: the queue started this run, and this backend runs it. Join it
 *   with `GET /sessions/:id/stream` after the stream ends.
 * - `paused` without `nextRunId`: nothing is sent; show the queue as paused.
 *   `pausedReason` says why, when it is known.
 *
 * @public
 */
export interface ChatQueueData extends ChatQueue {
  pausedReason?: ChatQueuePausedReason;
  nextRunId?: string;
}

/**
 * The data parts of the response stream, by the name after `data-`. The plan
 * part has the fixed id `plan`: a later one replaces an earlier one in the same
 * message.
 *
 * @public
 */
export interface ChatDataParts {
  run: ChatRunData;
  item: ChatItemData;
  notice: ChatNoticeData;
  plan: ChatPlan;
  inserted: ChatInsertedData;
  queue: ChatQueueData;
}

/**
 * The `errorText` of the `tool-output-error` part for a call whose result is
 * not known: the tool may have run, but its result was lost. The stream sends
 * it for a result with status `unknown`, and the screen shows "result unknown"
 * for it, live and after a reload.
 *
 * @public
 */
export const TOOL_RESULT_NOT_KNOWN = 'The result of the call is not known.';
