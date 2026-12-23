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

import { expect, Page, test } from '@playwright/test';
import { signIn, watch } from './support';

async function enter(page: Page, text: string) {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill(text);
  await input.press('Enter');
}

/**
 * End-to-end Retry flow with the scripted model server:
 * fake model fails -> unified notice is shown -> click Retry -> answer appears.
 */
test('model failure shows notice and Retry recovers with the answer', async ({
  page,
}) => {
  const shot = watch(page);
  await signIn(page);

  await enter(page, 'fail-once');
  await expect(
    page.getByText(
      'The model server refused the request. If it happens again, contact your administrator.',
    ),
  ).toBeVisible();
  const retryButton = page.getByRole('button', { name: 'Retry' });
  await expect(retryButton).toHaveCount(1);
  await shot('retry-01-failed');

  await retryButton.click();
  await expect(page.getByText('Retried')).toBeVisible();
  await expect(page.getByText('Recovered on retry.')).toBeVisible();
  await shot('retry-02-recovered');
});
