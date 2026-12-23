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

import { mockServices } from '@backstage/backend-test-utils';
import { AuditorAuditLog } from './AuditorAuditLog';

describe('AuditorAuditLog', () => {
  it('creates an auditor event with the user and the call, and ends it', async () => {
    const success = jest.fn();
    const fail = jest.fn();
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({ success, fail })),
    });
    const log = new AuditorAuditLog(auditor);
    const span = await log.begin({
      eventId: 'tool-call-approve',
      actorRef: 'user:default/jane',
      sessionId: 's1',
      runId: 'r1',
      callId: 'c1',
      toolId: 'demo:write',
      readOnly: false,
    });
    expect(auditor.createEvent).toHaveBeenCalledWith({
      eventId: 'tool-call-approve',
      severityLevel: 'medium',
      meta: {
        actor: 'user:default/jane',
        sessionId: 's1',
        runId: 'r1',
        toolCallId: 'c1',
        actionId: 'demo:write',
        readOnly: false,
      },
    });
    await span.success();
    expect(success).toHaveBeenCalled();
    await span.fail('nope');
    expect(fail).toHaveBeenCalledWith({ error: new Error('nope') });
  });
  it('puts the share as it is after the change in the meta, null for what it lacks', async () => {
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({
        success: jest.fn(),
        fail: jest.fn(),
      })),
    });
    const log = new AuditorAuditLog(auditor);
    await log.begin({
      eventId: 'session-share',
      actorRef: 'user:default/jane',
      sessionId: 's1',
      shareId: 'sh1',
      audience: 'subject',
      subjectRef: 'group:default/team',
      mode: 'live',
      outputsUpToSeq: 4,
      expiresAt: '2026-01-02T00:00:00.000Z',
    });
    expect(auditor.createEvent).toHaveBeenCalledWith({
      eventId: 'session-share',
      severityLevel: 'medium',
      meta: {
        actor: 'user:default/jane',
        sessionId: 's1',
        shareId: 'sh1',
        audience: 'subject',
        subjectRef: 'group:default/team',
        mode: 'live',
        upToSeq: null,
        outputsUpToSeq: 4,
        expiresAt: '2026-01-02T00:00:00.000Z',
      },
    });
  });

  it('records session-fork meta fields', async () => {
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({
        success: jest.fn(),
        fail: jest.fn(),
      })),
    });
    const log = new AuditorAuditLog(auditor);
    await log.begin({
      eventId: 'session-fork',
      actorRef: 'user:default/bob',
      sessionId: 's-copy',
      sourceSessionId: 's-orig',
      copiedItems: 4,
      copiedAttachments: 1,
    });
    expect(auditor.createEvent).toHaveBeenCalledWith({
      eventId: 'session-fork',
      severityLevel: 'medium',
      meta: {
        actor: 'user:default/bob',
        sessionId: 's-copy',
        sourceSessionId: 's-orig',
        copiedItems: 4,
        copiedAttachments: 1,
      },
    });
  });

  it.each(['run-start', 'run-cancel', 'run-approval-timeout'] as const)(
    'records %s with the user, the session and the run',
    async eventId => {
      const auditor = mockServices.auditor.mock({
        createEvent: jest.fn(async () => ({
          success: jest.fn(),
          fail: jest.fn(),
        })),
      });
      const log = new AuditorAuditLog(auditor);
      await log.begin({
        eventId,
        actorRef: 'user:default/jane',
        sessionId: 's1',
        runId: 'r1',
      });
      // Strict: the meta of a tool call has keys these events lack.
      expect(jest.mocked(auditor.createEvent).mock.calls[0][0]).toStrictEqual({
        eventId,
        severityLevel: 'medium',
        meta: {
          actor: 'user:default/jane',
          sessionId: 's1',
          runId: 'r1',
        },
      });
    },
  );

  it('records attachment-delete meta fields', async () => {
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({
        success: jest.fn(),
        fail: jest.fn(),
      })),
    });
    const log = new AuditorAuditLog(auditor);
    await log.begin({
      eventId: 'attachment-delete',
      actorRef: 'user:default/jane',
      sessionId: 's1',
      attachmentId: 'att-1',
    });
    expect(auditor.createEvent).toHaveBeenCalledWith({
      eventId: 'attachment-delete',
      severityLevel: 'medium',
      meta: {
        actor: 'user:default/jane',
        sessionId: 's1',
        attachmentId: 'att-1',
      },
    });
  });

  it('records session-expire meta fields (SE-07)', async () => {
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({
        success: jest.fn(),
        fail: jest.fn(),
      })),
    });
    const log = new AuditorAuditLog(auditor);
    await log.begin({
      eventId: 'session-expire',
      actorRef: 'user:default/jane',
      sessionId: 's1',
      runs: 2,
      items: 7,
      queuedMessages: 1,
    });
    expect(auditor.createEvent).toHaveBeenCalledWith({
      eventId: 'session-expire',
      severityLevel: 'medium',
      meta: {
        actor: 'user:default/jane',
        sessionId: 's1',
        runs: 2,
        items: 7,
        queuedMessages: 1,
      },
    });
  });

  it('records mcp-tool-change with the hashes and no description', async () => {
    const auditor = mockServices.auditor.mock({
      createEvent: jest.fn(async () => ({
        success: jest.fn(),
        fail: jest.fn(),
      })),
    });
    const log = new AuditorAuditLog(auditor);
    await log.begin({
      eventId: 'mcp-tool-change',
      serverId: 'k8s',
      toolName: 'get_pods',
      kind: 'changed',
      decision: 'blocked',
      hash: 'b'.repeat(64),
      expected: 'a'.repeat(64),
    });
    expect(jest.mocked(auditor.createEvent).mock.calls[0][0]).toStrictEqual({
      eventId: 'mcp-tool-change',
      severityLevel: 'medium',
      meta: {
        actor: 'system',
        serverId: 'k8s',
        toolName: 'get_pods',
        kind: 'changed',
        decision: 'blocked',
        hash: 'b'.repeat(64),
        expected: 'a'.repeat(64),
      },
    });
  });
});
