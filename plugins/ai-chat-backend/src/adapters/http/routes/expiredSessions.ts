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
import type { ExpiredSessionsController } from '../controllers/expiredSessions';
import type { RouteWrappers } from './types';

/** The sessions that the retention deleted, and a copy of one. */
export function addExpiredSessionRoutes(
  router: Router,
  { route }: RouteWrappers,
  expired: ExpiredSessionsController,
): void {
  router.get(
    '/expired-sessions',
    route(async (user, req, res) => {
      res.json(await expired.list(user, req.query));
    }),
  );
  router.get(
    '/expired-sessions/:id',
    route(async (user, req, res) => {
      res.json(await expired.get(user, req.params.id));
    }),
  );
  router.post(
    '/expired-sessions/:id/fork',
    route(async (user, req, res) => {
      res.status(201).json(await expired.fork(user, req.params.id));
    }),
  );
}
