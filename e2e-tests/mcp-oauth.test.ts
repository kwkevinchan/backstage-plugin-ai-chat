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

test('hides MCP accounts UI when no OAuth MCP servers are configured', async ({
  page,
}) => {
  const shot = watch(page);
  await signIn(page);

  await expect(page.getByText(/MCP accounts/)).toHaveCount(0);
  await shot('mcp-oauth-01-none-configured');
});

test('connects, refreshes tools on return, disconnects, and displays ?mcpAuthError= alert', async ({
  page,
}) => {
  const shot = watch(page);
  let status: 'disconnected' | 'connected' = 'disconnected';
  let toolsCalls = 0;

  await page.route('**/api/ai-chat/mcp/servers', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          servers: [{ id: 'github', prefix: 'gh', status }],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.route('**/api/ai-chat/mcp/servers/*/oauth/start', async route => {
    const body = route.request().postDataJSON() as {
      redirectAfter?: string;
    };
    const redirectAfter = body?.redirectAfter || '/ai-chat';
    // Simulate OAuth completion returning to the app URL.
    status = 'connected';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        authorizationUrl: new URL(redirectAfter, page.url()).toString(),
      }),
    });
  });

  await page.route('**/api/ai-chat/mcp/servers/*/oauth', async route => {
    if (route.request().method() === 'DELETE') {
      status = 'disconnected';
      await route.fulfill({ status: 204 });
      return;
    }
    await route.continue();
  });

  await page.route('**/api/ai-chat/sessions/*/tools', async route => {
    toolsCalls += 1;
    await route.continue();
  });

  await signIn(page);

  // Create a session so the session toolbar and tools list are active.
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('hello');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/ai-chat\/.+/);
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await expect.poll(() => toolsCalls).toBeGreaterThanOrEqual(1);
  await expect(page.getByText('MCP accounts (0 of 1 connected)')).toBeVisible();
  await shot('mcp-oauth-02-disconnected');

  // Expand MCP accounts and click Connect -> simulated callback returns connected.
  const callsBeforeConnect = toolsCalls;
  await page.getByText('MCP accounts (0 of 1 connected)').click();
  await page.getByRole('button', { name: 'Connect' }).click();

  await expect(page.getByText('MCP accounts (1 of 1 connected)')).toBeVisible();
  await expect.poll(() => toolsCalls).toBeGreaterThan(callsBeforeConnect);
  await shot('mcp-oauth-03-connected');

  // Disconnect -> status drops to disconnected and session tools refresh again.
  const callsBeforeDisconnect = toolsCalls;
  await page.getByText('MCP accounts (1 of 1 connected)').click();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('MCP accounts (0 of 1 connected)')).toBeVisible();
  await expect.poll(() => toolsCalls).toBeGreaterThan(callsBeforeDisconnect);

  // Navigate with ?mcpAuthError= -> banner appears, URL cleans up, Dismiss hides it.
  await page.goto('/ai-chat?mcpAuthError=access_denied');
  const alert = page
    .getByRole('alert')
    .filter({ hasText: /authorization was denied/i });
  await expect(alert).toBeVisible();
  await expect(page).not.toHaveURL(/mcpAuthError=/);
  await shot('mcp-oauth-04-auth-error');

  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toHaveCount(0);
});
