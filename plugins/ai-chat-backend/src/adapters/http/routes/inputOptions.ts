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

import type { Router } from 'express';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { SessionsController } from '../controllers/sessions';
import type { RouteWrappers } from './types';

/** What the user may choose from before a message: the toolsets and the settings of the input. */
export function addInputOptionRoutes(
  router: Router,
  { route }: RouteWrappers,
  sessions: SessionsController,
  inputConfig: ChatInputConfig,
): void {
  router.get(
    '/toolsets',
    route(async (user, _req, res) => {
      res.json(await sessions.toolsets(user));
    }),
  );
  router.get(
    '/input-config',
    route(async (_user, _req, res) => {
      res.json(inputConfig);
    }),
  );
}
