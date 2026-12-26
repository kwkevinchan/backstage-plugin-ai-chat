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
