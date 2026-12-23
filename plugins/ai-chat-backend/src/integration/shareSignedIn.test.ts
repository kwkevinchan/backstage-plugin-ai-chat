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
import type { PermissionsService } from '@backstage/backend-plugin-api';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import {
  AuthorizeResult,
  type PolicyDecision,
} from '@backstage/plugin-permission-common';
import { createConditionAuthorizer } from '@backstage/plugin-permission-node';
import { say, waitForAbort } from '@kwkevinchan/ai-chat-harness/testing';
import {
  aiChatRunCancelPermission,
  aiChatSessionReadPermission,
  aiChatToolsetUsePermission,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import express from 'express';
import request from 'supertest';
import { PermissionAccessControl } from '../adapters/backstage/PermissionAccessControl';
import {
  aiChatSessionConditions,
  createAiChatConditionalDecision,
  isSessionOwnerRule,
  isSharedWithRule,
  isSharedWithSignedInUsersRule,
} from '../adapters/backstage/sessionAccess';
import { isToolsetRule } from '../adapters/backstage/toolsetAccess';
import { createRouter } from '../adapters/http';
import { IMAGES } from '../__testUtils__/images';
import type { AccessControl } from '../application/ports';
import type { Principal } from '../domain';
import { createWorld, testInputConfig, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']> & { app: express.Express };

function userRefOf(credentials: unknown): string {
  return (
    (credentials as { principal?: { userEntityRef?: string } })?.principal
      ?.userEntityRef ?? ''
  );
}

function accessOf(
  read: PolicyDecision | 'isSharedWith' | 'isSharedWithSignedInUsers',
  cancel: PolicyDecision,
): AccessControl {
  const permissions = {
    authorize: async () => [{ result: AuthorizeResult.DENY }],
    authorizeConditional: async (
      requests: { permission: { name: string } }[],
      options?: { credentials?: unknown },
    ) => {
      const name = requests[0].permission.name;
      if (name === aiChatRunCancelPermission.name) return [cancel];
      if (name === aiChatToolsetUsePermission.name) {
        return [{ result: AuthorizeResult.ALLOW }];
      }
      if (read === 'isSharedWith' || read === 'isSharedWithSignedInUsers') {
        const userRef = userRefOf(options?.credentials);
        const owner = aiChatSessionConditions.isSessionOwner({
          userRefs: [userRef],
        });
        const extra =
          read === 'isSharedWith'
            ? aiChatSessionConditions.isSharedWith({
                subjectRefs: [userRef],
              })
            : aiChatSessionConditions.isSharedWithSignedInUsers({});
        return [
          createAiChatConditionalDecision(aiChatSessionReadPermission, {
            anyOf: [owner, extra],
          }),
        ];
      }
      return [read];
    },
  } as unknown as PermissionsService;
  return new PermissionAccessControl({
    permissions,
    authorizer: createConditionAuthorizer([
      isSessionOwnerRule,
      isSharedWithRule,
      isSharedWithSignedInUsersRule,
    ]),
    toolsetAuthorizer: createConditionAuthorizer([isToolsetRule]),
    permissionsEnabled: true,
  });
}

describe('signed-in shares', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function principalOf(name: string): Principal {
    const userRef = `user:default/${name}`;
    return {
      userRef,
      ownershipRefs: [userRef],
      credentials: mockCredentials.user(userRef),
      ...(name === 'guest' ? { guest: true } : {}),
    };
  }

  async function start(
    script: Parameters<World['backend']>[0],
    options: Parameters<typeof createWorld>[0] = {},
  ): Promise<Backend> {
    world = await createWorld(options);
    const b = world.backend(script);
    open.push(b.supervisor);
    const app = express()
      .use(
        createRouter({
          principal: async req => principalOf(req.header('x-user') ?? ''),
          useCases: b.useCases,
          inputConfig: testInputConfig,
          logger: b.logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );
    return { ...b, app };
  }

  const as = (user: string, test: request.Test) => test.set('x-user', user);

  async function newSession(b: Backend) {
    return (await as('jane', request(b.app).post('/sessions')).expect(201)).body
      .id as string;
  }

  async function send(
    b: Backend,
    id: string,
    text: string,
    extra: object = {},
  ) {
    await as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text, ...extra })
      .expect(200);
  }

  const share = (b: Backend, id: string, body: object) =>
    as('jane', request(b.app).post(`/sessions/${id}/shares`)).send(body);

  it('lets any signed-in user read, read images, follow the stream and copy after a signed-in share, and 404 before and after it is stopped', async () => {
    const b = await start([[say('one')]]);
    const id = await newSession(b);
    const image = (
      await as(
        'jane',
        request(b.app)
          .post(`/sessions/${id}/attachments`)
          .query({ name: 'shot' })
          .set('Content-Type', 'image/png'),
      )
        .send(IMAGES['image/png'])
        .expect(201)
    ).body.id as string;
    await send(b, id, 'first', { attachmentIds: [image] });

    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(404);
    await as('bob', request(b.app).get(`/sessions/${id}/stream`)).expect(404);
    await as(
      'bob',
      request(b.app).get(`/sessions/${id}/attachments/${image}`),
    ).expect(404);
    await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(404);

    const created = await share(b, id, {
      audience: 'signed-in',
      mode: 'live',
      includeLaterToolOutputs: true,
    }).expect(201);
    expect(created.body).toMatchObject({
      audience: 'signed-in',
      mode: 'live',
      expired: false,
    });
    expect(created.body.subjectRef).toBeUndefined();
    expect(
      shareEvents().map(event =>
        event.eventId === 'session-share'
          ? { audience: event.audience, subjectRef: event.subjectRef }
          : event,
      ),
    ).toEqual([{ audience: 'signed-in', subjectRef: null }]);

    const view = await as('bob', request(b.app).get(`/sessions/${id}`)).expect(
      200,
    );
    expect(view.body.shared).toBeDefined();
    expect(JSON.stringify(view.body.items)).toContain('one');
    await as(
      'bob',
      request(b.app).get(`/sessions/${id}/attachments/${image}`),
    ).expect(200);
    await as('bob', request(b.app).get(`/sessions/${id}/stream`)).expect(204);

    const copied = await as(
      'bob',
      request(b.app).post(`/sessions/${id}/fork`),
    ).expect(201);
    expect(copied.body.ownerRef).toBe('user:default/bob');

    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/shares/${created.body.id}`),
    ).expect(204);
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(404);
    await as('bob', request(b.app).get(`/sessions/${id}/stream`)).expect(404);
    await as(
      'bob',
      request(b.app).get(`/sessions/${id}/attachments/${image}`),
    ).expect(404);
    await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(404);
  });

  it('refuses a subject share without subjectRef and a signed-in share with one', async () => {
    const b = await start([]);
    const id = await newSession(b);
    const missing = await share(b, id, {}).expect(400);
    expect(missing.body.error.name).toBe('InputError');
    const withSubject = await share(b, id, {
      audience: 'signed-in',
      subjectRef: 'user:default/bob',
    }).expect(400);
    expect(withSubject.body.error.name).toBe('InputError');
    await as('jane', request(b.app).get(`/sessions/${id}/shares`))
      .expect(200)
      .then(res => expect(res.body.items).toEqual([]));
  });

  it('does not grant a signed-in share through isSharedWith', async () => {
    const named = accessOf('isSharedWith', { result: AuthorizeResult.DENY });
    const b = await start([[say('hi')]], { access: named });
    const id = await newSession(b);
    await share(b, id, { audience: 'signed-in' }).expect(201);
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(404);
  });

  it('grants a signed-in share through isSharedWithSignedInUsers until the share is stopped', async () => {
    const signedIn = accessOf('isSharedWithSignedInUsers', {
      result: AuthorizeResult.DENY,
    });
    const b = await start([[say('hi')]], { access: signedIn });
    const id = await newSession(b);
    const created = await share(b, id, { audience: 'signed-in' }).expect(201);
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(200);
    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/shares/${created.body.id}`),
    ).expect(204);
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(404);
  });

  it('does not let a signed-in-only reader stop a run when cancel is ALLOW, and does when they are also named', async () => {
    const access = accessOf(
      { result: AuthorizeResult.ALLOW },
      { result: AuthorizeResult.ALLOW },
    );
    const b = await start([waitForAbort], { access });
    const id = await newSession(b);
    await share(b, id, {
      audience: 'signed-in',
      mode: 'live',
      includeLaterToolOutputs: true,
    }).expect(201);
    const handle = await b.useCases.sendMessage.execute({
      principal: principalOf('jane'),
      sessionId: id,
      text: 'long',
    });
    await until(() => b.model.inputs.length === 1);
    await as(
      'bob',
      request(b.app).post(`/sessions/${id}/runs/${handle.runId}/cancel`),
    ).expect(404);
    expect((await world.runRow(handle.runId)).status).toBe('running');

    await share(b, id, { subjectRef: 'user:default/bob' }).expect(201);
    await as(
      'bob',
      request(b.app).post(`/sessions/${id}/runs/${handle.runId}/cancel`),
    ).expect(202);
    await handle.done;
    expect((await world.runRow(handle.runId)).status).toBe('cancelled');
  });

  it('unions a named live share with a signed-in snapshot: the named person sees new items, others stay at the snapshot', async () => {
    const b = await start([[say('one')], [say('two')]]);
    const id = await newSession(b);
    await send(b, id, 'first');
    const snapshot = await itemsOf(b, id, 'jane');
    await share(b, id, { audience: 'signed-in' }).expect(201);
    await share(b, id, {
      subjectRef: 'user:default/bob',
      mode: 'live',
      includeLaterToolOutputs: true,
    }).expect(201);
    await send(b, id, 'second');
    const later = await itemsOf(b, id, 'jane');
    expect(later.length).toBeGreaterThan(snapshot.length);
    expect(await itemsOf(b, id, 'bob')).toEqual(later);
    expect(await itemsOf(b, id, 'cara')).toEqual(snapshot);
  });

  it('refuses a new signed-in share when they are disabled, and still grants an existing one', async () => {
    const off = await start([[say('hi')]], {
      signedInUsers: { enabled: false },
    });
    const id = await newSession(off);
    const refused = await share(off, id, { audience: 'signed-in' }).expect(400);
    expect(refused.body.error.name).toBe('SignedInSharingDisabled');
    await world.knex('shares').insert({
      id: 'existing-signed-in',
      session_id: id,
      subject_ref: '*',
      up_to_seq: null,
      outputs_up_to_seq: 0,
      expires_at: null,
      created_by: 'user:default/jane',
      created_at: world.clock.now().toISOString(),
      revoked_at: null,
    });
    const existing = (
      await as('jane', request(off.app).get(`/sessions/${id}/shares`)).expect(
        200,
      )
    ).body.items[0];
    expect(existing.audience).toBe('signed-in');
    await as('bob', request(off.app).get(`/sessions/${id}`)).expect(200);
    await as(
      'jane',
      request(off.app).patch(`/sessions/${id}/shares/${existing.id}`),
    )
      .send({ includeToolOutputs: true })
      .expect(200);
  });

  it('does not grant a signed-in share to a guest when the policy returns ALLOW, and still grants a named share', async () => {
    const b = await start([[say('hi')]], {
      access: accessOf(
        { result: AuthorizeResult.ALLOW },
        { result: AuthorizeResult.ALLOW },
      ),
    });
    const id = await newSession(b);
    await share(b, id, { audience: 'signed-in' }).expect(201);
    await as('guest', request(b.app).get(`/sessions/${id}`)).expect(404);
    await share(b, id, { subjectRef: 'user:default/guest' }).expect(201);
    await as('guest', request(b.app).get(`/sessions/${id}`)).expect(200);
  });

  it('does not grant a signed-in share to a guest when the policy returns isSharedWithSignedInUsers', async () => {
    const b = await start([[say('hi')]], {
      access: accessOf('isSharedWithSignedInUsers', {
        result: AuthorizeResult.DENY,
      }),
    });
    const id = await newSession(b);
    await share(b, id, { audience: 'signed-in' }).expect(201);
    await as('guest', request(b.app).get(`/sessions/${id}`)).expect(404);
  });

  function shareEvents() {
    return world.audit.events.filter(event =>
      [
        'session-share',
        'session-share-update',
        'session-share-revoke',
      ].includes(event.eventId),
    );
  }

  async function itemsOf(b: Backend, id: string, user: string) {
    return (await as(user, request(b.app).get(`/sessions/${id}`)).expect(200))
      .body.items as unknown[];
  }
});
