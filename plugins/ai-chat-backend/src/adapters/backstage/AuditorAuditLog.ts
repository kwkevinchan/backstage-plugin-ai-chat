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

import type { AuditorService } from '@backstage/backend-plugin-api';
import type { AuditEvent, AuditLog, AuditSpan } from '../../application/ports';

/**
 * The audit log in the auditor of Backstage (O-02). The user goes into the
 * metadata: the auditor reads the actor from an HTTP request, and the loop
 * runs outside of the request that started it.
 */
export class AuditorAuditLog implements AuditLog {
  constructor(private readonly auditor: AuditorService) {}

  async begin(event: AuditEvent): Promise<AuditSpan> {
    const started = await this.auditor.createEvent({
      eventId: event.eventId,
      severityLevel: 'medium',
      meta: metaOf(event),
    });
    return {
      success: () => started.success(),
      fail: message => started.fail({ error: new Error(message) }),
    };
  }
}

function metaOf(event: AuditEvent) {
  switch (event.eventId) {
    case 'queued-message-send':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        runId: event.runId,
        queuedMessageId: event.queuedMessageId,
      };
    case 'run-start':
    case 'run-cancel':
    case 'run-approval-timeout':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        runId: event.runId,
      };
    case 'session-share':
    case 'session-share-update':
    case 'session-share-revoke':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        shareId: event.shareId,
        subjectRef: event.subjectRef,
        mode: event.mode,
        upToSeq: event.upToSeq ?? null,
        outputsUpToSeq: event.outputsUpToSeq ?? null,
        expiresAt: event.expiresAt ?? null,
      };
    case 'session-fork':
      return {
        actor: event.actorRef,
        sourceSessionId: event.sourceSessionId,
        sessionId: event.sessionId,
        copiedItems: event.copiedItems,
        copiedAttachments: event.copiedAttachments,
      };
    case 'session-expire':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        runs: event.runs,
        items: event.items,
        queuedMessages: event.queuedMessages,
      };
    case 'attachment-delete':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        attachmentId: event.attachmentId,
      };
    case 'mcp-tool-change':
      return {
        actor: 'system',
        serverId: event.serverId,
        toolName: event.toolName,
        kind: event.kind,
        decision: event.decision,
        hash: event.hash,
        expected: event.expected ?? null,
      };
    case 'async-task-dispatch':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        runId: event.runId,
        toolCallId: event.callId,
        actionId: event.toolId,
        sourceId: event.sourceId,
        taskId: event.taskId ?? null,
        requestedBy: event.requestedBy,
        approvedBy: event.approvedBy,
        approval: event.approval,
        grantId: event.grantId ?? null,
        grantExpiresAt: event.grantExpiresAt ?? null,
        grantFingerprint: event.grantFingerprint ?? null,
      };
    case 'async-task-terminal':
      return {
        actor: event.actorRef,
        onBehalfOf: event.onBehalfOf,
        sessionId: event.sessionId,
        taskId: event.taskId,
        sourceId: event.sourceId,
        status: event.status,
      };
    case 'delegation-issue':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        useCase: event.useCase,
        approvalMode: event.approvalMode,
      };
    case 'delegation-sub-issue':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        parentDelegationId: event.parentDelegationId,
        depth: event.depth,
      };
    case 'delegation-renew-failed':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        errorName: event.errorName,
      };
    case 'delegation-revoke':
    case 'delegation-expire':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        keycloakRevoked: event.keycloakRevoked,
        reason: event.reason ?? null,
      };
    case 'delegation-direct-write':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        runId: event.runId,
        toolId: event.toolId,
      };
    case 'delegation-pending-create':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        actionId: event.actionId,
        toolId: event.toolId,
        reason: event.reason,
      };
    case 'delegation-pending-approve':
    case 'delegation-pending-reject':
    case 'delegation-pending-execute':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        actionId: event.actionId,
        toolId: event.toolId,
        status: event.status,
      };
    case 'delegation-circuit-breaker':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        blockedCallsCount: event.blockedCallsCount,
      };
    case 'delegation-redispatch':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        stepId: event.stepId,
        usedSteps: event.usedSteps,
      };
    case 'delegation-run-start':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        runId: event.runId,
        runKind: event.runKind,
      };
    case 'delegation-run-end':
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        chainId: event.chainId,
        delegationId: event.delegationId,
        runId: event.runId,
        runKind: event.runKind,
        endReason: event.endReason,
      };
    default:
      return {
        actor: event.actorRef,
        sessionId: event.sessionId,
        runId: event.runId,
        toolCallId: event.callId,
        actionId: event.toolId,
        readOnly: event.readOnly,
      };
  }
}
