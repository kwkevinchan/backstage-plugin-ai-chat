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

import { defineConfig } from '@playwright/test';

/**
 * Takes the screenshots of the user guide: 1920 x 1080, light theme, the
 * legacy development app, the development backend and the scripted model
 * server (scripts/fake-llm.mjs). It is not part of the smoke test.
 *
 *   yarn docs:screenshots
 *
 * The pictures go to docs/images. DOCS_SHOT_DIR writes them to another
 * directory. The pages and the backend are the ones of the smoke test: the
 * same ports and the same environment variables (see playwright.config.ts).
 * The backend keeps its data in memory, so the lists of conversations start
 * empty when the backend starts fresh.
 */
const appUrl = process.env.SMOKE_APP_URL ?? 'http://localhost:3000';
const backendUrl = process.env.SMOKE_BACKEND_URL ?? 'http://localhost:7007';
const llmPort = process.env.FAKE_LLM_PORT ?? '4010';

export default defineConfig({
  testDir: 'docs-screenshots',
  timeout: 300_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  webServer: [
    {
      command: 'node scripts/fake-llm.mjs',
      url: `http://127.0.0.1:${llmPort}/health`,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'yarn workspace app start',
      url: appUrl,
      reuseExistingServer: true,
      timeout: 600_000,
    },
    {
      command: 'yarn workspace backend start',
      url: `${backendUrl}/.backstage/health/v1/readiness`,
      reuseExistingServer: true,
      timeout: 600_000,
      env: { ...process.env, APP_CONFIG_aiChat_llm_images: 'true' },
    },
  ],
  use: {
    baseURL: appUrl,
    colorScheme: 'light',
    viewport: { width: 1920, height: 1080 },
    trace: 'off',
  },
  outputDir: 'node_modules/.cache/docs-screenshots',
  projects: [{ name: 'user-guide' }],
});
