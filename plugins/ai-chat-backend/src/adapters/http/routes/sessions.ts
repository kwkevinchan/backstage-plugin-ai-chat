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
import type { SessionsController } from '../controllers/sessions';
import type { RouteWrappers } from './types';

/** The sessions of the user and the tools of one. */
export function addSessionRoutes(
  router: Router,
  { route }: RouteWrappers,
  sessions: SessionsController,
): void {
  router.get(
    '/sessions',
    route(async (user, req, res) => {
      res.json(await sessions.list(user, req.query));
    }),
  );
  router.post(
    '/sessions',
    route(async (user, req, res) => {
      res.status(201).json(await sessions.create(user, req.body));
    }),
  );
  router.get(
    '/sessions/:id',
    route(async (user, req, res) => {
      res.json(await sessions.get(user, req.params.id, req.query));
    }),
  );
  router.patch(
    '/sessions/:id',
    route(async (user, req, res) => {
      res.json(await sessions.update(user, req.params.id, req.body));
    }),
  );
  router.delete(
    '/sessions/:id',
    route(async (user, req, res) => {
      await sessions.delete(user, req.params.id);
      res.status(204).end();
    }),
  );
  router.get(
    '/sessions/:id/tools',
    route(async (user, req, res) => {
      res.json(await sessions.tools(user, req.params.id));
    }),
  );
}
