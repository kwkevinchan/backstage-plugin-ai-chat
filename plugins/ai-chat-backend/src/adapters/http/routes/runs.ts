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
import type { RunsController } from '../controllers/runs';
import type { RouteWrappers } from './types';

/** Starts, continues and ends a run. */
export function addRunRoutes(
  router: Router,
  { route, withDispatch }: RouteWrappers,
  runs: RunsController,
): void {
  router.post(
    '/sessions/:id/runs',
    withDispatch('model', async (user, req, res) => {
      await runs.send(user, req.params.id, req.body, res);
    }),
  );
  router.post(
    '/sessions/:id/runs/:runId/messages',
    route(async (user, req, res) => {
      res
        .status(201)
        .json(
          await runs.insert(user, req.params.id, req.params.runId, req.body),
        );
    }),
  );
  router.get(
    '/sessions/:id/runs/:runId/model-inputs',
    route(async (user, req, res) => {
      res.json(await runs.modelInputs(user, req.params.id, req.params.runId));
    }),
  );
  router.post(
    '/sessions/:id/runs/:runId/retry',
    withDispatch('model', async (user, req, res) => {
      await runs.retry(user, req.params.id, req.params.runId, res);
    }),
  );
  router.post(
    '/sessions/:id/runs/:runId/cancel',
    route(async (user, req, res) => {
      await runs.cancel(user, req.params.id, req.params.runId);
      res.status(202).json({});
    }),
  );
  router.post(
    '/sessions/:id/tool-calls/:callId/decision',
    withDispatch('model', async (user, req, res) => {
      const answer = await runs.decide(
        user,
        req.params.id,
        req.params.callId,
        req.body,
        res,
      );
      if (answer) res.json(answer);
    }),
  );
  router.post(
    '/sessions/:id/resume',
    withDispatch('model', async (user, req, res) => {
      if (!(await runs.resume(user, req.params.id, req.body, res))) {
        res.status(204).end();
      }
    }),
  );
}

/** The events of the active run of a session. */
export function addStreamRoute(
  router: Router,
  { route }: RouteWrappers,
  runs: RunsController,
): void {
  router.get(
    '/sessions/:id/stream',
    route(async (user, req, res) => {
      if (!(await runs.follow(user, req.params.id, req.query, res))) {
        res.status(204).end();
      }
    }),
  );
}
