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

import type { Request, RequestHandler, Response } from 'express';
import type { Principal } from '../../../domain';
import type { DispatchTrigger } from '../../tokenExchange/context';

export type RouteHandler = (
  principal: Principal,
  req: Request,
  res: Response,
) => Promise<void>;

/** What `createRouter` puts around the handler of a route. */
export type RouteWrappers = {
  route(handler: RouteHandler): RequestHandler;
  withDispatch(trigger: DispatchTrigger, handler: RouteHandler): RequestHandler;
};
