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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { callTool } from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import compression from 'compression';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { createRouter } from '../../adapters/http';
import {
  parseSse,
  readMessage,
} from '../../adapters/http/__testUtils__/uiMessageStream';
import { principalFromRequest } from '../../adapters/backstage/principalFromRequest';
import { createWorld, testInputConfig } from '.';

export type World = Awaited<ReturnType<typeof createWorld>>;
export type Backend = ReturnType<World['backend']>;

export const JANE = mockCredentials.user.header('user:default/jane');
export const MALLORY = mockCredentials.user.header('user:default/mallory');
export const write = (name = 'x') => callTool('m1', 'demo:write', { name });

/** The principal of a mock credential, for calling a use case directly. */
export async function principal(header: string) {
  const ref = header.includes('mallory')
    ? 'user:default/mallory'
    : 'user:default/jane';
  return {
    userRef: ref,
    ownershipRefs: [ref],
    credentials: mockCredentials.user(ref),
  };
}

/**
 * The routes of the plugin on a real database, a scripted model and the real
 * controllers, behind the error handler of Backstage. The users are the ones
 * of the mock credentials. Each test gets a new world, given to `onWorld`.
 */
export function httpRoutes(onWorld?: (world: World) => void) {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];
  const servers: Server[] = [];

  beforeEach(async () => {
    world = await createWorld();
    onWorld?.(world);
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function app(
    host: Backend,
    options: { compression?: boolean; keepAliveMs?: number } = {},
  ) {
    const logger = mockServices.rootLogger();
    const httpAuth = mockServices.httpAuth();
    const userInfo = mockServices.userInfo();
    const auth = mockServices.auth();
    const application = express();
    if (options.compression)
      application.use(compression() as unknown as express.RequestHandler);
    return application
      .use(
        createRouter({
          principal: req =>
            principalFromRequest(req, { httpAuth, userInfo, auth }),
          useCases: host.useCases,
          inputConfig: testInputConfig,
          logger: host.logger,
          keepAliveMs: options.keepAliveMs,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger,
        }).error(),
      );
  }

  function backend(...args: Parameters<World['backend']>) {
    const b = world.backend(...args);
    open.push(b.supervisor);
    return { ...b, app: app(b) };
  }

  /** Listens on a port, for responses that are read while they are written. */
  async function listen(application: express.Express) {
    const server = createServer(application);
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const as = (user: string, test: request.Test) =>
    test.set('Authorization', user);

  /** The status of a request, so a test can assert it with `expect`. */
  const statusOf = async (test: request.Test) => (await test).status;

  async function newSession(b: ReturnType<typeof backend>, user = JANE) {
    const res = await as(user, request(b.app).post('/sessions')).expect(201);
    return res.body.id as string;
  }

  function send(b: ReturnType<typeof backend>, sessionId: string, text = 'go') {
    return as(JANE, request(b.app).post(`/sessions/${sessionId}/runs`)).send({
      text,
    });
  }

  /** Runs a message that stops for an approval; returns the stream and the call ids. */
  async function waiting(b: ReturnType<typeof backend>, sessionId: string) {
    const res = await send(b, sessionId).expect(200);
    const chunks = await parseSse(res.text);
    const callIds = chunks
      .filter(c => c.type === 'tool-approval-request')
      .map(c => (c as any).approvalId as string);
    return { res, chunks, callIds, message: await readMessage(chunks) };
  }

  return {
    app,
    backend,
    open,
    listen,
    as,
    statusOf,
    newSession,
    send,
    waiting,
  };
}
