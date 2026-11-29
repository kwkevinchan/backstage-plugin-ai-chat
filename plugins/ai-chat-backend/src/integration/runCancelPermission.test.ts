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

import type { PermissionsService } from '@backstage/backend-plugin-api';
import {
  AuthorizeResult,
  type PolicyDecision,
} from '@backstage/plugin-permission-common';
import { createConditionAuthorizer } from '@backstage/plugin-permission-node';
import { waitForAbort } from '@kwkevinchan/ai-chat-harness/testing';
import { aiChatRunCancelPermission } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { PermissionAccessControl } from '../adapters/backstage/PermissionAccessControl';
import {
  isSessionOwnerRule,
  isSharedWithRule,
} from '../adapters/backstage/sessionAccess';
import { isToolsetRule } from '../adapters/backstage/toolsetAccess';
import { createWorld, jane, mallory, until } from './__testUtils__';

/**
 * The permission framework with a policy of the test: `cancel` is the
 * decision of `ai-chat.run.cancel`; every other permission is ALLOW, so a
 * session is read by its owner and the shares.
 */
function accessOf(cancel: PolicyDecision, permissionsEnabled: boolean) {
  const permissions = {
    authorize: async () => [{ result: AuthorizeResult.DENY }],
    authorizeConditional: async (
      requests: { permission: { name: string } }[],
    ) =>
      requests[0].permission.name === aiChatRunCancelPermission.name
        ? [cancel]
        : [{ result: AuthorizeResult.ALLOW }],
  } as unknown as PermissionsService;
  return new PermissionAccessControl({
    permissions,
    authorizer: createConditionAuthorizer([
      isSessionOwnerRule,
      isSharedWithRule,
    ]),
    toolsetAuthorizer: createConditionAuthorizer([isToolsetRule]),
    permissionsEnabled,
  });
}

describe('who may stop a run (D-38)', () => {
  let world: Awaited<ReturnType<typeof createWorld>>;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  /** A run of Jane that waits for its stop, and its session shared with Mallory. */
  async function runningRun(
    cancel: PolicyDecision,
    permissionsEnabled: boolean,
    { shared = true } = {},
  ) {
    world = await createWorld({ access: accessOf(cancel, permissionsEnabled) });
    const a = world.backend([waitForAbort]);
    open.push(a.supervisor);
    const session = await world.newSession();
    if (shared) {
      await a.useCases.shareSession.execute({
        principal: jane,
        sessionId: session.id,
        subjectRef: mallory.userRef,
      });
    }
    const handle = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'long',
    });
    await until(() => a.model.inputs.length === 1);
    const cancelAs = (principal: typeof jane) =>
      a.useCases.cancelRun.execute({
        principal,
        sessionId: session.id,
        runId: handle.runId,
      });
    return { a, session, handle, cancelAs };
  }

  const cancelEvents = () =>
    world.audit.events.filter(e => e.eventId === 'run-cancel');

  it('by default, the owner stops the run and a sharee gets the answer of a session that does not exist', async () => {
    const { handle, cancelAs } = await runningRun(
      { result: AuthorizeResult.ALLOW },
      false,
    );
    await expect(cancelAs(mallory)).rejects.toMatchObject({
      code: 'NOT_SESSION_OWNER',
    });
    expect((await world.runRow(handle.runId)).status).toBe('running');
    expect(cancelEvents()).toEqual([]);

    expect(await cancelAs(jane)).toBe(true);
    await handle.done;
    expect((await world.runRow(handle.runId)).status).toBe('cancelled');
  });

  it('a policy that allows the cancel lets a sharee stop the run of the owner', async () => {
    const { handle, session, cancelAs } = await runningRun(
      { result: AuthorizeResult.ALLOW },
      true,
    );
    expect(await cancelAs(mallory)).toBe(true);
    await handle.done;
    expect((await world.runRow(handle.runId)).status).toBe('cancelled');
    expect(cancelEvents()).toEqual([
      {
        eventId: 'run-cancel',
        actorRef: 'user:default/mallory',
        sessionId: session.id,
        runId: handle.runId,
        outcome: 'success',
      },
    ]);
  });

  it('a policy that allows the cancel does not open a session the caller cannot read', async () => {
    const { handle, cancelAs } = await runningRun(
      { result: AuthorizeResult.ALLOW },
      true,
      { shared: false },
    );
    await expect(cancelAs(mallory)).rejects.toMatchObject({
      code: 'NOT_SESSION_OWNER',
    });
    expect((await world.runRow(handle.runId)).status).toBe('running');
    expect(await cancelAs(jane)).toBe(true);
    await handle.done;
  });

  it('a policy that denies the cancel refuses the owner too', async () => {
    const { handle, cancelAs } = await runningRun(
      { result: AuthorizeResult.DENY },
      true,
    );
    await expect(cancelAs(jane)).rejects.toMatchObject({
      code: 'NOT_SESSION_OWNER',
    });
    expect((await world.runRow(handle.runId)).status).toBe('running');
    expect(cancelEvents()).toEqual([]);
  });
});
