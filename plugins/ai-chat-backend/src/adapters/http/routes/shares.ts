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
import type { SharesController } from '../controllers/shares';
import type { RouteWrappers } from './types';

/** Who a session is shared with, and a copy of a session. */
export function addShareRoutes(
  router: Router,
  { route }: RouteWrappers,
  shares: SharesController,
): void {
  router.get(
    '/share-recipients',
    route(async (user, req, res) => {
      res.json(await shares.search(user, req.query));
    }),
  );
  router.get(
    '/sessions/:id/shares',
    route(async (user, req, res) => {
      res.json(await shares.list(user, req.params.id));
    }),
  );
  router.post(
    '/sessions/:id/shares',
    route(async (user, req, res) => {
      res.status(201).json(await shares.create(user, req.params.id, req.body));
    }),
  );
  router.patch(
    '/sessions/:id/shares/:shareId',
    route(async (user, req, res) => {
      res.json(
        await shares.update(user, req.params.id, req.params.shareId, req.body),
      );
    }),
  );
  router.delete(
    '/sessions/:id/shares/:shareId',
    route(async (user, req, res) => {
      await shares.revoke(user, req.params.id, req.params.shareId);
      res.status(204).end();
    }),
  );
  router.post(
    '/sessions/:id/fork',
    route(async (user, req, res) => {
      res.status(201).json(await shares.fork(user, req.params.id, req.body));
    }),
  );
}
