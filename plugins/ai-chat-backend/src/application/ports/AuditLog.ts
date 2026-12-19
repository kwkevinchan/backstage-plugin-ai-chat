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
 * What the audit log records about a tool call (O-02): the decision of the
 * user, and the run of a tool that is not read-only.
 */
export type ToolAuditEvent = {
  eventId: 'tool-call-approve' | 'tool-call-deny' | 'tool-call-invoke';
  /** The entity ref of the user the event is for. */
  actorRef: string;
  sessionId: string;
  runId: string;
  callId: string;
  toolId: string;
  readOnly: boolean;
};

/**
 * A queued message that starts a run (IN-17). No HTTP request of the user
 * makes it (the queue sends it when the run before it ended), so the event says
 * whose message it is.
 */
export type QueueAuditEvent = {
  eventId: 'queued-message-send';
  /** The entity ref of the user the event is for. */
  actorRef: string;
  sessionId: string;
  /** The run the message started. */
  runId: string;
  queuedMessageId: string;
};

/**
 * A run that the user starts by a message or stops (D-37), or a run whose
 * approval wait timed out.
 */
export type RunAuditEvent = {
  eventId: 'run-start' | 'run-cancel' | 'run-approval-timeout';
  /** The entity ref of the user who started, stopped, or owned the run. */
  actorRef: string;
  sessionId: string;
  runId: string;
};

/**
 * A change of a share (SH-06). The fields are the share as it is after the
 * change; an absent seq or `expiresAt` is one the share does not have.
 */
export type ShareAuditEvent = {
  eventId: 'session-share' | 'session-share-update' | 'session-share-revoke';
  /** The entity ref of the user who made the change. */
  actorRef: string;
  sessionId: string;
  shareId: string;
  subjectRef: string;
  mode: 'snapshot' | 'live';
  upToSeq?: number;
  outputsUpToSeq?: number;
  /** ISO 8601. */
  expiresAt?: string;
};

/** A fork (copy) of a session into a new session owned by the caller (SH-06, IN-19). */
export type ForkAuditEvent = {
  eventId: 'session-fork';
  /** The entity ref of the user who copied the session. */
  actorRef: string;
  /** The source session that was copied. */
  sourceSessionId: string;
  /** The new session created for the caller. */
  sessionId: string;
  copiedItems: number;
  copiedAttachments: number;
};

/** Deletion of a pending attachment by its owner. */
export type AttachmentAuditEvent = {
  eventId: 'attachment-delete';
  /** The entity ref of the user who deleted the attachment. */
  actorRef: string;
  sessionId: string;
  attachmentId: string;
};

/**
 * A session that the retention writes to the object store before it deletes
 * it (SE-07). No request of a user makes it: the event says whose session
 * it is.
 */
export type ExpireAuditEvent = {
  eventId: 'session-expire';
  /** The entity ref of the owner of the session. */
  actorRef: string;
  sessionId: string;
  runs: number;
  items: number;
  queuedMessages: number;
};

/**
 * A long-running task the chat handed to an action (the dispatch). The record
 * names who asked and who approved. It does not contain the user's token, the
 * action input, or a human-identity grant (at most the grant id, its expiry
 * and a fingerprint).
 */
export type AsyncTaskAuditEvent = {
  eventId: 'async-task-dispatch';
  /** The entity ref of the user the task is for. */
  actorRef: string;
  sessionId: string;
  runId: string;
  callId: string;
  toolId: string;
  sourceId: string;
  taskId?: string;
  requestedBy: string;
  approvedBy: string;
  approval: 'allow' | 'approval';
  /** Set when a human-identity grant was minted. Never the grant itself. */
  grantId?: string;
  grantExpiresAt?: string;
  grantFingerprint?: string;
};

/**
 * A tool of an external MCP server whose definition changed after it was first
 * seen, or does not match the hashes the administrator pinned. No request of a
 * user makes it. It carries hashes only, never the description or the schema.
 */
export type McpToolChangeAuditEvent = {
  eventId: 'mcp-tool-change';
  serverId: string;
  /** The remote tool name, without the id prefix. */
  toolName: string;
  kind: 'changed' | 'pin-mismatch' | 'not-pinned';
  /** `blocked`: the tool is not offered and cannot be called. */
  decision: 'blocked' | 'accepted';
  /** SHA-256 (hex) of the definition now served. */
  hash: string;
  /** SHA-256 (hex) of the definition it was compared with. */
  expected?: string;
};

/**
 * Recorded when the background watchdog detects that an async task reached a
 * terminal status and dispatches completion notifications on behalf of the
 * session owner. Contains no task content.
 */
export type AsyncTaskTerminalAuditEvent = {
  eventId: 'async-task-terminal';
  /** The service principal performing the background notification. */
  actorRef: string;
  /** The entity ref of the session owner notified. */
  onBehalfOf: string;
  sessionId: string;
  taskId: string;
  sourceId: string;
  status: 'completed' | 'failed' | 'canceled';
};

/**
 * Lifecycle events for delegated-run grants (issue, sub-delegation, renewal
 * failure, revocation, expiration). Carries identifiers and fixed reason
 * labels only — never tokens, refresh tokens, JWEs, or tool payloads.
 */
export type DelegationAuditEvent =
  | {
      eventId: 'delegation-issue';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      useCase: 'proactive_report' | 'subagent';
      approvalMode: 'manual' | 'auto_approved' | 'fixed_template';
    }
  | {
      eventId: 'delegation-sub-issue';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      parentDelegationId: string;
      depth: number;
    }
  | {
      eventId: 'delegation-renew-failed';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      errorName: string;
    }
  | {
      eventId: 'delegation-revoke' | 'delegation-expire';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      keycloakRevoked: boolean;
      reason?: string;
    }
  | {
      eventId: 'delegation-direct-write';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      runId: string;
      toolId: string;
    }
  | {
      eventId: 'delegation-pending-create';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      actionId: string;
      toolId: string;
      reason: string;
    }
  | {
      eventId:
        | 'delegation-pending-approve'
        | 'delegation-pending-reject'
        | 'delegation-pending-execute';
      actorRef: string;
      sessionId: string;
      chainId: string;
      actionId: string;
      toolId: string;
      status: string;
    }
  | {
      eventId: 'delegation-circuit-breaker';
      actorRef: string;
      sessionId: string;
      chainId: string;
      blockedCallsCount: number;
    }
  | {
      eventId: 'delegation-redispatch';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      stepId: string;
      usedSteps: number;
    }
  | {
      eventId: 'delegation-run-start';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      runId: string;
      runKind: 'delegated_child' | 'delegated_report';
    }
  | {
      eventId: 'delegation-run-end';
      actorRef: string;
      sessionId: string;
      chainId: string;
      delegationId: string;
      runId: string;
      runKind: 'delegated_child' | 'delegated_report';
      endReason: string;
    };

export type AuditEvent =
  | ToolAuditEvent
  | ExpireAuditEvent
  | QueueAuditEvent
  | RunAuditEvent
  | ShareAuditEvent
  | ForkAuditEvent
  | AttachmentAuditEvent
  | AsyncTaskAuditEvent
  | AsyncTaskTerminalAuditEvent
  | DelegationAuditEvent
  | McpToolChangeAuditEvent;

/** An event that has begun; end it with `success` or `fail`. */
export interface AuditSpan {
  success(): Promise<void>;
  /** `message` is for the log of the auditor; keep secrets out of it. */
  fail(message: string): Promise<void>;
}

/** Where the audit events go. */
export interface AuditLog {
  begin(event: AuditEvent): Promise<AuditSpan>;
}
