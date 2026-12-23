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

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { expect, Page, test } from '@playwright/test';

/**
 * The screenshots of the user guide pages 15 (use the chat) and 16 (share and
 * copy a conversation). Run it with `yarn docs:screenshots`; see
 * playwright.docs.config.ts.
 *
 * The scripted model server answers every message, so nothing needs an API
 * key. The development app signs in one user only. Two screens need a second
 * person or a bucket for expired conversations, and the script fakes only
 * that part of the answer of the backend, in the browser:
 *
 *  - The conversation of a sharee: the answer of `GET /sessions/:id` gets the
 *    `shared` field that the backend adds for a sharee, and loses `runs`.
 *  - The expired conversations: `GET /expired-sessions` lists a conversation
 *    of the user, and `GET /expired-sessions/:id` returns it in the form of an
 *    expired one. The backend has no bucket for them in the development
 *    setup.
 *
 * Every other screen comes from the real backend.
 */

/** Searches the recipient menu of the share dialog and picks one candidate. */
async function pickRecipient(
  dialog: ReturnType<Page['getByRole']>,
  text: string,
  subjectRef: string,
) {
  await dialog.getByRole('combobox', { name: 'Recipient' }).fill(text);
  await dialog
    .getByRole('listbox', { name: 'Recipients' })
    .getByRole('option')
    .filter({ hasText: subjectRef })
    .first()
    .click();
  await expect(
    dialog.getByRole('button', { name: 'Change recipient' }),
  ).toBeVisible();
}

const shotDir = process.env.DOCS_SHOT_DIR ?? join('docs', 'images');

const box = (page: Page) => page.getByLabel('Message', { exact: true });
const timeline = (page: Page) =>
  page.getByRole('region', { name: 'Conversation', exact: true });
const sidebar = (page: Page) =>
  page.getByRole('navigation', { name: 'Conversations' });
const approvalCard = (page: Page, title = 'Restart a service') =>
  page.getByRole('region', { name: `Approval: ${title}` });

/** A message cannot start while the run of the last one goes on. */
async function say(page: Page, text: string) {
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await box(page).fill(text);
  await box(page).press('Enter');
}

async function newChat(page: Page) {
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(box(page)).toHaveValue('');
}

async function signIn(page: Page) {
  await page.goto('/');
  const enter = page.getByRole('button', { name: 'Enter' });
  await expect(enter).toBeVisible();
  await enter.click();
  await expect(enter).toBeHidden();
  await page.goto('/ai-chat');
  await expect(box(page)).toBeVisible();
}

/**
 * Takes one picture of the window, once the conversation has stopped moving.
 * `settle` false takes it while a run goes on.
 */
async function shot(page: Page, name: string, settle = true) {
  mkdirSync(shotDir, { recursive: true });
  const conversation = timeline(page);
  if (settle && (await conversation.count())) {
    await expect(conversation).toHaveAttribute('aria-busy', 'false');
  }
  // Leave the pointer on no row: a hovered row shows more buttons.
  await page.mouse.move(1900, 1070);
  await page.screenshot({
    path: join(shotDir, `${name}.png`),
    animations: 'disabled',
  });
}

/** A PNG with a gradient, so that the image of the draft is easy to see. */
function gradientPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      row[1 + x * 3] = Math.round((x / width) * 255);
      row[2 + x * 3] = Math.round((y / height) * 255);
      row[3 + x * 3] = 160;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The session id at the end of the address of the open conversation. */
function sessionIdOf(page: Page): string {
  const id = new URL(page.url()).pathname.split('/').pop();
  if (!id) throw new Error(`No conversation in ${page.url()}`);
  return id;
}

const EXPIRED_LIST_URL = /\/api\/ai-chat\/expired-sessions(\?.*)?$/;
const EXPIRED_ITEM_URL = /\/api\/ai-chat\/expired-sessions\/([^/?]+)(\?.*)?$/;

/** Renames the open conversation with the rename button of its row. */
async function renameOpen(page: Page, title: string) {
  const row = sidebar(page)
    .locator('button[aria-current="true"]')
    .locator('..')
    .locator('..');
  await row.getByRole('button', { name: /^Rename conversation / }).click();
  await sidebar(page)
    .getByRole('textbox', { name: 'Conversation title' })
    .fill(title);
  await sidebar(page).getByRole('button', { name: 'Save title' }).click();
  await expect(sidebar(page).getByText(title)).toBeVisible();
}

test('screenshots of the user guide', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);

  // 15: the page, a reply with a tool call, and the tool opened.
  await shot(page, 'chat-01-home-empty');

  await say(page, 'list services');
  const row = page.locator('details', { hasText: 'List services' });
  await expect(row.getByText('Done')).toBeVisible();
  await expect(
    page.getByText('Here is the result of the action'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await shot(page, 'chat-02-reply-tool-folded');
  const readOnlyId = sessionIdOf(page);

  await row.locator('summary').click();
  await expect(row.getByText('"restarts": 0').first()).toBeVisible();
  await shot(page, 'chat-03-tool-expanded');

  // 15: an action that changes something waits for approval.
  await newChat(page);
  await say(page, 'restart payments');
  const waiting = approvalCard(page);
  await expect(waiting.getByRole('button', { name: 'Allow' })).toBeVisible();
  await shot(page, 'chat-04-approval-waiting');
  await waiting.getByRole('button', { name: 'Allow' }).click();
  await expect(waiting.getByText('Done')).toBeVisible();
  await expect(
    page.getByText('Here is the result of the action'),
  ).toBeVisible();
  await shot(page, 'chat-05-approval-allowed');

  await newChat(page);
  await say(page, 'restart search');
  const refused = approvalCard(page);
  await expect(refused.getByRole('button', { name: 'Deny' })).toBeVisible();
  await refused.getByRole('button', { name: 'Deny' }).click();
  await expect(page.getByText('I did not run that action')).toBeVisible();
  await shot(page, 'chat-06-approval-denied');

  // 15: a message while a run goes on: inserted, then queued.
  await newChat(page);
  await say(page, 'hold 12');
  await expect(page.getByText(/\bheld3\b/)).toBeVisible();
  await box(page).fill('then list the services');
  await box(page).press('Control+Enter');
  await expect(page.getByRole('region', { name: 'Queue' })).toContainText(
    'Queued (1)',
  );
  await shot(page, 'chat-07-message-queued', false);
  // The run goes on, so Enter inserts the message into it.
  await box(page).fill('also use the staging cluster');
  await box(page).press('Enter');
  await expect(
    page.getByRole('list', { name: 'Waiting to be read' }),
  ).toContainText('also use the staging cluster');
  await shot(page, 'chat-08-message-inserted', false);
  await expect(page.getByText('then list the services').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Queue' })).toBeHidden({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0, {
    timeout: 60_000,
  });

  // 15: Stop ends a run that goes on.
  await newChat(page);
  await say(page, 'story');
  await expect(page.getByText(/word3\b/)).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(
    page.getByText('The last run stopped before it gave an answer.'),
  ).toBeVisible();
  await shot(page, 'chat-09-stopped');

  // 15: the toolsets of the conversation.
  await newChat(page);
  await say(page, 'list services');
  await expect(
    page.locator('details', { hasText: 'List services' }).getByText('Done'),
  ).toBeVisible();
  await page.getByText(/^Toolsets \(/).click();
  await shot(page, 'chat-10-toolsets');
  await page.getByText(/^Toolsets \(/).click();

  // 15: an image and references in the message.
  await newChat(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'dashboard.png',
    mimeType: 'image/png',
    buffer: gradientPng(480, 270),
  });
  await expect(
    page.getByRole('button', { name: 'Remove dashboard.png' }),
  ).toBeVisible();
  await expect(page.getByText('Uploading...')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add reference' }).click();
  await shot(page, 'chat-11-reference-menu');
  await page.getByRole('menuitem', { name: 'Catalog entity' }).click();
  const picker = page.getByRole('dialog', { name: 'Catalog entity' });
  await picker
    .getByRole('searchbox', { name: 'Search the catalog' })
    .fill('payments');
  await expect(
    picker.getByRole('button', { name: /Example payments service/ }),
  ).toBeVisible();
  await shot(page, 'chat-12-reference-picker');
  await picker
    .getByRole('button', { name: /Example payments service/ })
    .click();
  await expect(
    page
      .getByRole('list', { name: 'Sent with the message' })
      .getByText('example-payments'),
  ).toBeVisible();
  await box(page).fill('what is on this dashboard?');
  await shot(page, 'chat-13-draft-with-image-and-reference');
  await box(page).press('Enter');
  await expect(
    page.getByRole('list', { name: 'References of the message' }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'dashboard.png' })).toBeVisible();
  await expect(page.getByText(/I can see 1 image/)).toBeVisible();
  await shot(page, 'chat-14-message-with-image-and-reference');

  // 15: the list of conversations, with a pinned one and the archived ones.
  await renameOpen(page, 'Dashboard question');
  await page.goto(`/ai-chat/${readOnlyId}`);
  await expect(
    page.getByText('Here is the result of the action'),
  ).toBeVisible();
  await renameOpen(page, 'Service overview');
  await sidebar(page)
    .getByRole('button', { name: 'Pin conversation Service overview' })
    .click();
  await expect(
    sidebar(page).getByRole('button', {
      name: 'Unpin conversation Service overview',
    }),
  ).toBeVisible();
  await sidebar(page)
    .getByRole('button', { name: 'Archive conversation Dashboard question' })
    .click();
  await sidebar(page).getByLabel('Show archived').check();
  await expect(
    sidebar(page).getByText('Archived', { exact: true }),
  ).toBeVisible();
  await shot(page, 'chat-15-session-list');
  await sidebar(page).getByLabel('Show archived').uncheck();
  await page.goto(`/ai-chat/${readOnlyId}`);

  // 16: the share dialog.
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('region', { name: 'Share conversation' });
  await pickRecipient(dialog, 'alice', 'user:default/alice');
  await dialog.getByRole('button', { name: 'Create share' }).click();
  await expect(
    dialog.getByRole('list', { name: 'Active shares' }),
  ).toContainText('user:default/alice (snapshot');
  await pickRecipient(dialog, 'platform', 'group:default/platform-team');
  await dialog.getByLabel('Mode').selectOption('live');
  await expect(dialog.getByRole('note')).toBeVisible();
  await shot(page, 'chat-16-share-dialog');
  // The copy button writes the address of the conversation to the clipboard.
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(
    dialog.getByRole('button', { name: 'Link copied' }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${new URL(page.url()).origin}/ai-chat/${readOnlyId}`,
  );
  await dialog.getByRole('button', { name: 'Create share' }).click();
  await expect(
    dialog.getByRole('list', { name: 'Active shares' }),
  ).toContainText('group:default/platform-team (live');
  await dialog.getByRole('button', { name: 'Close share dialog' }).click();
  await expect(
    page.getByRole('status', { name: 'Live sharing' }),
  ).toBeVisible();
  await shot(page, 'chat-17-live-sharing-banner');

  // 16: what a sharee sees, and the copy that the sharee makes. The answer of
  // the backend gets the `shared` field of a sharee (see the top of this file).
  // The copy itself is the real request: the backend copies the messages.
  const sharedUrl = new RegExp(`/api/ai-chat/sessions/${readOnlyId}(\\?.*)?$`);
  await page.route(sharedUrl, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const detail = await response.json();
    delete detail.runs;
    detail.shared = {
      mode: 'snapshot',
      snapshotAt: new Date().toISOString(),
    };
    return route.fulfill({ response, json: detail });
  });
  await page.goto(`/ai-chat/${readOnlyId}`);
  const banner = page.getByRole('status', { name: 'Shared conversation' });
  await expect(banner).toBeVisible();
  await expect(
    page.getByText('Here is the result of the action'),
  ).toBeVisible();
  await shot(page, 'chat-18-shared-view');

  await banner.getByRole('button', { name: 'Copy to my sessions' }).click();
  await expect(page).not.toHaveURL(new RegExp(`${readOnlyId}$`));
  await page.unroute(sharedUrl);
  await expect(page.getByText('list services').first()).toBeVisible();
  await expect(
    page.getByRole('status', { name: 'Shared conversation' }),
  ).toHaveCount(0);
  await shot(page, 'chat-19-copied-conversation');

  // 16: the expired conversations. The development backend has no bucket for
  // them, so the answers of the two requests are made from the conversation
  // that was just copied.
  const detailResponse = page.waitForResponse(
    response =>
      response.request().method() === 'GET' &&
      new RegExp(`/api/ai-chat/sessions/${sessionIdOf(page)}(\\?.*)?$`).test(
        response.url(),
      ),
  );
  await page.reload();
  const detail = await (await detailResponse).json();
  const expiredAt = new Date(Date.now() - 3 * 24 * 3_600_000).toISOString();
  const expiredId = 'expired-service-overview';
  await page.route(EXPIRED_LIST_URL, route =>
    route.fulfill({
      json: {
        enabled: true,
        items: [
          {
            id: expiredId,
            agentId: detail.session.agentId,
            title: 'Service overview (old)',
            createdAt: detail.session.createdAt,
            updatedAt: detail.session.updatedAt,
            expiredAt,
          },
        ],
      },
    }),
  );
  await page.route(EXPIRED_ITEM_URL, route =>
    route.fulfill({
      json: {
        session: {
          ...detail.session,
          id: expiredId,
          title: 'Service overview (old)',
        },
        expiredAt,
        runs: detail.runs ?? [],
        items: detail.items,
        queue: [],
      },
    }),
  );
  await page.goto('/ai-chat');
  await sidebar(page).getByRole('tab', { name: 'Expired' }).click();
  await expect(
    sidebar(page).getByRole('list', { name: 'Expired conversations' }),
  ).toBeVisible();
  await shot(page, 'chat-20-expired-list');
  await sidebar(page).getByText('Service overview (old)').click();
  await expect(
    page.getByRole('status', { name: 'Expired conversation' }),
  ).toBeVisible();
  await expect(
    page.getByText('Here is the result of the action'),
  ).toBeVisible();
  await shot(page, 'chat-21-expired-view');
  await page.unroute(EXPIRED_LIST_URL);
  await page.unroute(EXPIRED_ITEM_URL);

  // 15: the floating panel, on the page of an entity.
  const entityPage = '/catalog/default/component/example-payments';
  await page.goto(entityPage);
  await expect(
    page.getByRole('button', { name: 'Open AI chat' }),
  ).toBeVisible();
  await shot(page, 'chat-22-panel-closed');
  await page.getByRole('button', { name: 'Open AI chat' }).click();
  const panel = page.getByRole('complementary', { name: 'AI chat' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Message', { exact: true }).fill('list services');
  await panel.getByLabel('Message', { exact: true }).press('Enter');
  await expect(
    panel.getByText('Here is the result of the action'),
  ).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await shot(page, 'chat-23-floating-panel');
  await panel.getByRole('button', { name: 'Close AI chat' }).click();

  // 15: the AI chat tab of an entity, with a conversation bound to it.
  await page.goto('/ai-chat?entityRef=component:default/example-payments');
  await say(page, 'list services');
  await expect(
    page.locator('details', { hasText: 'List services' }).getByText('Done'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await renameOpen(page, 'Payments restart check');
  await page.goto(`${entityPage}/ai-chat`);
  await expect(sidebar(page).getByText('Payments restart check')).toBeVisible();
  await shot(page, 'chat-24-entity-tab');
});
