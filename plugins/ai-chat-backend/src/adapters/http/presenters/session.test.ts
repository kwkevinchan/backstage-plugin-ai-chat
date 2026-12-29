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

import type { Item } from '@kwkevinchan/ai-chat-harness';
import { toChatQueuedMessage, toChatSessionDetail } from './session';
import type { QueuedMessage } from '../../../domain';
import type { SessionView } from '../../../application';

const session = {
  id: 's1',
  ownerRef: 'user:default/jane',
  agentId: 'default',
  enabledToolsets: [],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('toChatSessionDetail', () => {
  it('does not send reasoning providerMetadata to the browser (D-33)', () => {
    const item = {
      kind: 'reasoning',
      text: 'think',
      providerMetadata: { anthropic: { signature: 'secret-sig' } },
      sessionId: 's1',
      seq: 2,
      runId: 'r1',
      createdAt: '2026-01-01T00:00:00.000Z',
    } as Item;
    const view = {
      session,
      items: [item],
      insertStates: new Map(),
      awaitingDecision: [],
      resumable: false,
      queue: { items: [], paused: false },
    } as unknown as SessionView;
    const detail = toChatSessionDetail(view);
    expect(detail.items).toEqual([
      {
        kind: 'reasoning',
        text: 'think',
        sessionId: 's1',
        seq: 2,
        runId: 'r1',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(detail)).not.toContain('secret-sig');
    expect(JSON.stringify(detail)).not.toContain('providerMetadata');
  });

  it('strips approval.page from approval items in HTTP responses', () => {
    const item = {
      kind: 'approval',
      callId: 'c1',
      decision: 'allow',
      decidedBy: 'user:default/jane',
      page: {
        path: '/catalog/default/component/payments',
        snapshot: 'Sensitive page snapshot',
        data: { step: 2 },
      },
      sessionId: 's1',
      seq: 3,
      runId: 'r1',
      createdAt: '2026-01-01T00:00:00.000Z',
    } as Item;
    const view = {
      session,
      items: [item],
      insertStates: new Map(),
      awaitingDecision: [],
      resumable: false,
      queue: { items: [], paused: false },
    } as unknown as SessionView;
    const detail = toChatSessionDetail(view);
    expect(detail.items).toEqual([
      {
        kind: 'approval',
        callId: 'c1',
        decision: 'allow',
        decidedBy: 'user:default/jane',
        sessionId: 's1',
        seq: 3,
        runId: 'r1',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(detail)).not.toContain('Sensitive page snapshot');
    expect(detail.items[0]).not.toHaveProperty('page');
  });

  it('strips the snapshot of a user message page and keeps the page card', () => {
    const item = {
      kind: 'user_message',
      text: 'why?',
      page: {
        path: '/acme/deploys/42',
        label: 'Deploy 42',
        alerts: ['Deploy failed'],
        snapshot: 'Sensitive page snapshot',
      },
      sessionId: 's1',
      seq: 1,
      runId: 'r1',
      createdAt: '2026-01-01T00:00:00.000Z',
    } as Item;
    const view = {
      session,
      items: [item],
      insertStates: new Map(),
      awaitingDecision: [],
      resumable: false,
      queue: { items: [], paused: false },
    } as unknown as SessionView;
    const detail = toChatSessionDetail(view);
    expect(detail.items).toEqual([
      {
        ...item,
        page: {
          path: '/acme/deploys/42',
          label: 'Deploy 42',
          alerts: ['Deploy failed'],
        },
      },
    ]);
    expect(JSON.stringify(detail)).not.toContain('Sensitive page snapshot');
  });

  it('strips the snapshot of a queued message page', () => {
    const queued = toChatQueuedMessage({
      id: 'q1',
      position: 1,
      text: 'next',
      attachments: [],
      page: { path: '/acme/deploys/42', snapshot: 'Sensitive page snapshot' },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as unknown as QueuedMessage);
    expect(queued.page).toEqual({ path: '/acme/deploys/42' });
    expect(JSON.stringify(queued)).not.toContain('Sensitive page snapshot');
  });
});
