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

import { expect, test } from '@playwright/test';
import { signIn, watch } from './support';

// Minimal 1x1 PNG bytes for binary artifact preview testing.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

const TINY_PDF = Buffer.from('%PDF-1.4\n%EOF\n', 'utf8');

test('renders A2A AUTH_REQUIRED card, completes OAuth return resume, previews/downloads binary artifacts, and displays ?a2aAuthError= alert', async ({
  page,
}) => {
  const shot = watch(page);
  let startedPayload: { redirectAfter?: string; externalTaskId?: string } = {};
  let resumedCount = 0;
  let attachmentRequests = 0;

  const sessionId = 'a2a-e2e-session-1';
  const now = new Date().toISOString();

  await page.route(`**/api/ai-chat/sessions/${sessionId}`, async route => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const baseItems: Array<Record<string, unknown>> = [
      {
        sessionId,
        runId: 'r-1',
        seq: 1,
        createdAt: now,
        kind: 'user_message',
        text: 'Deploy release v2',
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 2,
        createdAt: now,
        kind: 'tool_call',
        callId: 'c-auth-1',
        toolId: 'a2a:auth-required',
        input: { targetId: 'deploy-bot' },
        schemaHash: '',
        readOnly: true,
        policy: 'allow',
        step: 1,
        position: 0,
        readUpToSeq: 1,
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 3,
        createdAt: now,
        kind: 'tool_result',
        callId: 'c-auth-1',
        status: 'ok',
        output: {
          version: 1,
          kind: 'ai-chat.auth-required',
          targetId: 'deploy-bot',
          message: 'Please connect your deploy account to continue.',
          externalTaskId: 'task-auth-99',
        },
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 4,
        createdAt: now,
        kind: 'tool_call',
        callId: 'c-art-img',
        toolId: 'a2a:artifact',
        input: {
          name: 'chart.png',
          mediaType: 'image/png',
          size: TINY_PNG.byteLength,
        },
        schemaHash: '',
        readOnly: true,
        policy: 'allow',
        step: 1,
        position: 1,
        readUpToSeq: 1,
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 5,
        createdAt: now,
        kind: 'tool_result',
        callId: 'c-art-img',
        status: 'ok',
        output: {
          version: 1,
          kind: 'ai-chat.artifact',
          sessionId,
          attachmentId: 'att-img-1',
          name: 'chart.png',
          mediaType: 'image/png',
          size: TINY_PNG.byteLength,
        },
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 6,
        createdAt: now,
        kind: 'tool_call',
        callId: 'c-art-pdf',
        toolId: 'a2a:artifact',
        input: {
          name: 'report.pdf',
          mediaType: 'application/pdf',
          size: TINY_PDF.byteLength,
        },
        schemaHash: '',
        readOnly: true,
        policy: 'allow',
        step: 1,
        position: 2,
        readUpToSeq: 1,
      },
      {
        sessionId,
        runId: 'r-1',
        seq: 7,
        createdAt: now,
        kind: 'tool_result',
        callId: 'c-art-pdf',
        status: 'ok',
        output: {
          version: 1,
          kind: 'ai-chat.artifact',
          sessionId,
          attachmentId: 'att-pdf-1',
          name: 'report.pdf',
          mediaType: 'application/pdf',
          size: TINY_PDF.byteLength,
        },
      },
    ];
    if (resumedCount > 0) {
      baseItems.push(
        {
          sessionId,
          runId: 'r-2',
          seq: 8,
          createdAt: now,
          kind: 'user_message',
          text: 'Authorization completed. Please continue.',
        },
        {
          sessionId,
          runId: 'r-2',
          seq: 9,
          createdAt: now,
          kind: 'agent_message',
          text: 'Resumed deployment successfully.',
          readUpToSeq: 8,
        },
      );
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        session: {
          id: sessionId,
          ownerRef: 'user:default/guest',
          title: 'A2A Deploy Agent',
          agentId: 'default',
          enabledToolsets: [],
          pinned: false,
          createdAt: now,
          updatedAt: now,
        },
        items: baseItems,
        awaitingDecision: [],
        resumable: false,
        queue: { items: [], paused: false },
      }),
    });
  });

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/tools`,
    async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/queue`,
    async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], paused: false }),
      });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/shares`,
    async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/delegations`,
    async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/async-tasks*`,
    async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/stream`,
    async route => {
      await route.fulfill({ status: 204 });
    },
  );

  await page.route(
    `**/api/ai-chat/sessions/${sessionId}/attachments/*`,
    async route => {
      attachmentRequests += 1;
      const url = route.request().url();
      if (url.endsWith('/att-img-1')) {
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: TINY_PNG,
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'Content-Disposition': 'attachment; filename="report.pdf"',
        },
        body: TINY_PDF,
      });
    },
  );

  await page.route('**/api/ai-chat/a2a/targets/*/oauth/start', async route => {
    startedPayload = route.request().postDataJSON() as {
      redirectAfter?: string;
      externalTaskId?: string;
    };
    const base = startedPayload.redirectAfter || `/ai-chat/${sessionId}`;
    const returnUrl = new URL(base, page.url());
    returnUrl.searchParams.set('a2aAuthConnected', 'deploy-bot');
    if (startedPayload.externalTaskId) {
      returnUrl.searchParams.set(
        'externalTaskId',
        startedPayload.externalTaskId,
      );
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorizationUrl: returnUrl.toString() }),
    });
  });

  await page.route(`**/api/ai-chat/sessions/${sessionId}/runs`, async route => {
    resumedCount += 1;
    const sse = [
      `data: ${JSON.stringify({ type: 'start', messageId: 'run_r-2' })}\n\n`,
      `data: ${JSON.stringify({ type: 'start-step' })}\n\n`,
      `data: ${JSON.stringify({ type: 'text-start', id: 't1' })}\n\n`,
      `data: ${JSON.stringify({
        type: 'text-delta',
        id: 't1',
        delta: 'Resumed deployment successfully.',
      })}\n\n`,
      `data: ${JSON.stringify({ type: 'text-end', id: 't1' })}\n\n`,
      `data: ${JSON.stringify({ type: 'finish-step' })}\n\n`,
      `data: ${JSON.stringify({ type: 'finish', finishReason: 'stop' })}\n\n`,
    ].join('');
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse,
    });
  });

  await signIn(page);
  await page.goto(`/ai-chat/${sessionId}`);

  // 1. Pinned AUTH_REQUIRED card + binary artifact preview & PDF download card are visible.
  const authCard = page.getByRole('region', {
    name: 'Authorization required: deploy-bot',
  });
  await expect(authCard).toBeVisible();
  await expect(authCard.getByText('task-auth-99')).toBeVisible();

  await expect(page.getByRole('img', { name: 'chart.png' })).toBeVisible();
  const pdfCard = page.getByRole('region', { name: 'Artifact: report.pdf' });
  await expect(pdfCard).toBeVisible();
  await expect(pdfCard.getByRole('button', { name: 'Download' })).toBeVisible();
  await expect.poll(() => attachmentRequests).toBeGreaterThanOrEqual(1);
  await shot('a2a-01-auth-and-artifacts');

  // 2. Clicking Authorize & continue starts OAuth with externalTaskId, returns, and auto-resumes.
  await authCard.getByRole('button', { name: 'Authorize & continue' }).click();
  await expect.poll(() => startedPayload.externalTaskId).toBe('task-auth-99');
  await expect.poll(() => resumedCount).toBeGreaterThanOrEqual(1);
  await expect(page).not.toHaveURL(/a2aAuthConnected=/);
  await expect(
    page.getByText('Resumed deployment successfully.'),
  ).toBeVisible();
  await shot('a2a-02-resumed');

  // 3. ?a2aAuthError= renders dismissible alert and cleans query param.
  await page.goto('/ai-chat?a2aAuthError=access_denied');
  const alert = page
    .getByRole('alert')
    .filter({ hasText: /A2A authorization was denied/i });
  await expect(alert).toBeVisible();
  await expect(page).not.toHaveURL(/a2aAuthError=/);
  await shot('a2a-03-auth-error');

  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toHaveCount(0);
});
