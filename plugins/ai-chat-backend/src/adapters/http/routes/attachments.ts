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
import type { AttachmentsController } from '../controllers/attachments';
import type { RouteWrappers } from './types';

/** The images of a session. */
export function addAttachmentRoutes(
  router: Router,
  { route }: RouteWrappers,
  attachments: AttachmentsController,
): void {
  router.post(
    '/sessions/:id/attachments',
    route(async (user, req, res) => {
      res
        .status(201)
        .json(await attachments.upload(user, req.params.id, req, res));
    }),
  );
  router.get(
    '/sessions/:id/attachments/:attachmentId',
    route(async (user, req, res) => {
      await attachments.read(
        user,
        req.params.id,
        req.params.attachmentId,
        req,
        res,
      );
    }),
  );
  router.delete(
    '/sessions/:id/attachments/:attachmentId',
    route(async (user, req, res) => {
      await attachments.delete(user, req.params.id, req.params.attachmentId);
      res.status(204).end();
    }),
  );
}
