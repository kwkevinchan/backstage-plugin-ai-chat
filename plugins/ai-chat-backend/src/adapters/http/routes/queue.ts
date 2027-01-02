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
import type { QueueController } from '../controllers/queue';
import type { RunsController } from '../controllers/runs';
import type { RouteWrappers } from './types';

/** The messages that wait for the run to end. */
export function addQueueRoutes(
  router: Router,
  { route, withDispatch }: RouteWrappers,
  queue: QueueController,
  runs: RunsController,
): void {
  router.get(
    '/sessions/:id/queue',
    route(async (user, req, res) => {
      res.json(await queue.list(user, req.params.id));
    }),
  );
  router.post(
    '/sessions/:id/queue',
    route(async (user, req, res) => {
      res.status(201).json(await queue.add(user, req.params.id, req.body));
    }),
  );
  router.put(
    '/sessions/:id/queue/order',
    route(async (user, req, res) => {
      res.json(await queue.reorder(user, req.params.id, req.body));
    }),
  );
  router.post(
    '/sessions/:id/queue/resume',
    withDispatch('model', async (user, req, res) => {
      if (!(await runs.resumeQueue(user, req.params.id, res))) {
        res.status(204).end();
      }
    }),
  );
  router.post(
    '/sessions/:id/queue/:queuedId/send-now',
    withDispatch('model', async (user, req, res) => {
      await runs.sendQueuedNow(user, req.params.id, req.params.queuedId, res);
    }),
  );
  router.patch(
    '/sessions/:id/queue/:queuedId',
    route(async (user, req, res) => {
      res.json(
        await queue.update(user, req.params.id, req.params.queuedId, req.body),
      );
    }),
  );
  router.delete(
    '/sessions/:id/queue/:queuedId',
    route(async (user, req, res) => {
      await queue.remove(user, req.params.id, req.params.queuedId);
      res.status(204).end();
    }),
  );
  router.post(
    '/sessions/:id/queue/:queuedId/insert',
    route(async (user, req, res) => {
      res
        .status(201)
        .json(
          await queue.insert(
            user,
            req.params.id,
            req.params.queuedId,
            req.body,
          ),
        );
    }),
  );
}
