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
import type { DelegationsController } from '../controllers/delegations';
import { toHttpError } from '../errorMapping';
import type { RouteWrappers } from './types';

/** Drafts, sign-in and steering of the delegations of a session. */
export function addDelegationRoutes(
  router: Router,
  { route }: RouteWrappers,
  delegations: DelegationsController,
): void {
  router.post(
    '/sessions/:id/delegations/draft',
    route(async (user, req, res) => {
      res.status(201).json(await delegations.proposePlan(user, req.params.id));
    }),
  );
  router.get(
    '/sessions/:id/delegations/drafts',
    route(async (user, req, res) => {
      res.json(await delegations.listDrafts(user, req.params.id));
    }),
  );
  router.post(
    '/sessions/:id/delegations/drafts/:draftId/authorize',
    route(async (user, req, res) => {
      res.json(
        await delegations.authorizeDraft(
          user,
          req.params.id,
          req.params.draftId,
          req.body,
        ),
      );
    }),
  );
  router.get('/delegations/oauth/callback', async (req, res) => {
    try {
      const result = await delegations.completeOAuthCallback({
        state: req.query.state,
        code: req.query.code,
        error: req.query.error,
      });
      res.redirect(302, result.redirectUrl);
    } catch (error) {
      throw toHttpError(error);
    }
  });
  router.post(
    '/sessions/:id/delegations/drafts/:draftId/confirm',
    route(async (user, req, res) => {
      res.json(
        await delegations.confirmDraft(user, req.params.id, req.params.draftId),
      );
    }),
  );
  router.post(
    '/sessions/:id/delegations/drafts/:draftId/reject',
    route(async (user, req, res) => {
      await delegations.rejectDraft(user, req.params.id, req.params.draftId);
      res.status(204).end();
    }),
  );
  router.get(
    '/sessions/:id/delegations',
    route(async (user, req, res) => {
      res.json(await delegations.listDelegations(user, req.params.id));
    }),
  );
  router.post(
    '/sessions/:id/delegations/:delegationId/approve-step',
    route(async (user, req, res) => {
      res.json(
        await delegations.approveStep(
          user,
          req.params.id,
          req.params.delegationId,
          req.body,
        ),
      );
    }),
  );
  router.post(
    '/sessions/:id/delegations/:delegationId/messages',
    route(async (user, req, res) => {
      res.json(
        await delegations.appendMessage(
          user,
          req.params.id,
          req.params.delegationId,
          req.body,
        ),
      );
    }),
  );
  router.post(
    '/sessions/:id/delegations/:delegationId/stop',
    route(async (user, req, res) => {
      res.json(
        await delegations.stopDelegation(
          user,
          req.params.id,
          req.params.delegationId,
          req.body,
        ),
      );
    }),
  );
}
