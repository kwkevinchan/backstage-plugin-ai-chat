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
import type { BackgroundTasksController } from '../controllers/backgroundTasks';
import type { RouteWrappers } from './types';

/** The background work of the user in all their sessions. */
export function addBackgroundTaskRoutes(
  router: Router,
  { route }: RouteWrappers,
  backgroundTasks: BackgroundTasksController,
): void {
  router.get(
    '/background-tasks',
    route(async (user, req, res) => {
      res.json(await backgroundTasks.list(user, req.query));
    }),
  );
}
