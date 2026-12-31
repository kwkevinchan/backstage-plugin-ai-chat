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

import { LeaseLost } from '@kwkevinchan/ai-chat-harness';
import { RunAlreadyActive, RunNotFound, UnreadMessages } from '../../domain';
import {
  CONSTRAINT_ERROR,
  NEW_SESSION,
  createPersistence,
  databaseErrorOf,
} from './__testUtils__';

describe('KnexRunRepository', () => {
  let p: Awaited<ReturnType<typeof createPersistence>>;
  let sessionId: string;

  beforeEach(async () => {
    p = await createPersistence();
    sessionId = (await p.sessions.create(NEW_SESSION)).id;
  });

  afterEach(async () => {
    await p.cleanup();
  });

  describe('start', () => {
    it('makes a running run that this backend holds', async () => {
      const run = await p.runs.start(sessionId);
      expect(run).toMatchObject({
        sessionId,
        status: 'running',
        cancelRequested: false,
        usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
        fence: { runId: run.id, leaseOwner: run.leaseOwner },
      });
      expect(run.leaseOwner).toEqual(expect.any(String));
      expect(run.leaseExpiresAt).toBe('2026-01-01T00:00:30.000Z');
      expect(await p.runs.get(run.id)).toEqual(
        (({ fence: _fence, ...rest }) => rest)(run),
      );
      expect(await p.runs.findActive(sessionId)).toMatchObject({ id: run.id });
    });

    it('refuses a second run while the first one is running or waits for an approval (H-03)', async () => {
      const run = await p.runs.start(sessionId);
      await expect(p.runs.start(sessionId)).rejects.toBeInstanceOf(
        RunAlreadyActive,
      );
      await p.runs.transition(run.id, 'waiting_approval');
      await expect(p.runs.start(sessionId)).rejects.toMatchObject({
        code: 'RUN_ALREADY_ACTIVE',
        sessionId,
      });
    });

    it('lets only one of several callers at the same time start a run (H-03)', async () => {
      const backends = [p.runs, p.newRuns(), p.newRuns()];
      const results = await Promise.allSettled(
        Array.from({ length: 9 }, (_v, i) => backends[i % 3].start(sessionId)),
      );
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const reasons = results.flatMap(r =>
        r.status === 'rejected' ? [r.reason] : [],
      );
      expect(reasons).toHaveLength(8);
      expect(reasons.every(reason => reason instanceof RunAlreadyActive)).toBe(
        true,
      );
      expect(
        await p.knex('runs').where({ session_id: sessionId }),
      ).toHaveLength(1);
    });

    it('allows a new run once the run before has ended, and runs of other sessions at the same time', async () => {
      const run = await p.runs.start(sessionId);
      const other = await p.sessions.create(NEW_SESSION);
      await expect(p.runs.start(other.id)).resolves.toBeDefined();
      await p.runs.transition(run.id, 'completed', { endReason: 'done' });
      const next = await p.runs.start(sessionId);
      expect(next).toMatchObject({ status: 'running' });
      expect(next.id).not.toBe(run.id);
    });

    it('does not make a run for a session that does not exist', async () => {
      await expect(
        databaseErrorOf(p.runs.start('no-such-session')),
      ).resolves.toMatch(CONSTRAINT_ERROR);
    });
  });

  describe('heartbeat and usage', () => {
    it('renews the lease and tells whether the user asked to stop', async () => {
      const run = await p.runs.start(sessionId);
      p.clock.advance(20);
      expect(await p.runs.heartbeat(run.fence)).toEqual({
        cancelRequested: false,
      });
      expect((await p.runs.get(run.id)).leaseExpiresAt).toBe(
        '2026-01-01T00:00:50.000Z',
      );
      expect(await p.runs.requestCancel(run.id)).toBe(true);
      expect(await p.runs.heartbeat(run.fence)).toEqual({
        cancelRequested: true,
      });
    });

    it('stores the usage, with a fraction of a second', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.recordUsage(run.fence, {
        stepsUsed: 3,
        toolCallsUsed: 2,
        elapsedSeconds: 12.345678,
      });
      expect((await p.runs.get(run.id)).usage).toEqual({
        stepsUsed: 3,
        toolCallsUsed: 2,
        elapsedSeconds: 12.345678,
      });
    });

    it('stores the tokens, and none while no call has reported them', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.recordUsage(run.fence, {
        stepsUsed: 1,
        toolCallsUsed: 0,
        elapsedSeconds: 1,
      });
      expect((await p.runs.get(run.id)).usage).toEqual({
        stepsUsed: 1,
        toolCallsUsed: 0,
        elapsedSeconds: 1,
      });

      await p.runs.recordUsage(run.fence, {
        stepsUsed: 2,
        toolCallsUsed: 1,
        elapsedSeconds: 2,
        inputTokens: 1234,
        outputTokens: 56,
        lastInputTokens: 789,
        cachedInputTokens: 1000,
        cacheWriteTokens: 0,
      });
      await p.runs.transition(run.id, 'completed', {
        leaseOwner: run.leaseOwner,
      });
      expect((await p.runs.get(run.id)).usage).toEqual({
        stepsUsed: 2,
        toolCallsUsed: 1,
        elapsedSeconds: 2,
        inputTokens: 1234,
        outputTokens: 56,
        lastInputTokens: 789,
        cachedInputTokens: 1000,
        cacheWriteTokens: 0,
      });
    });

    it('throws LeaseLost for an owner that does not hold the lease', async () => {
      const run = await p.runs.start(sessionId);
      const stale = { runId: run.id, leaseOwner: 'backend-b' };
      await expect(p.runs.heartbeat(stale)).rejects.toBeInstanceOf(LeaseLost);
      await expect(
        p.runs.recordUsage(stale, {
          stepsUsed: 1,
          toolCallsUsed: 1,
          elapsedSeconds: 1,
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect((await p.runs.get(run.id)).usage.stepsUsed).toBe(0);
    });

    it('throws LeaseLost after the run has ended or waits for an approval', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'waiting_approval');
      await expect(p.runs.heartbeat(run.fence)).rejects.toBeInstanceOf(
        LeaseLost,
      );
    });
  });

  describe('acquireLease', () => {
    it('refuses while another backend holds a live lease', async () => {
      const run = await p.runs.start(sessionId);
      p.clock.advance(29);
      expect(await p.newRuns().acquireLease(run.id)).toBeUndefined();
      expect((await p.runs.get(run.id)).leaseOwner).toBe(run.leaseOwner);
    });

    it('takes an expired lease, and the old owner loses it', async () => {
      const run = await p.runs.start(sessionId);
      p.clock.advance(31);
      const taken = await p.newRuns().acquireLease(run.id);
      expect(taken).toMatchObject({ status: 'running' });
      expect(taken?.fence.leaseOwner).not.toBe(run.fence.leaseOwner);
      expect(taken?.leaseOwner).toBe(taken?.fence.leaseOwner);
      await expect(p.runs.heartbeat(run.fence)).rejects.toBeInstanceOf(
        LeaseLost,
      );
    });

    it('gives a new fence to the same backend that takes a run again after its lease expired', async () => {
      const run = await p.runs.start(sessionId);
      p.clock.advance(31);
      const again = await p.runs.acquireLease(run.id);
      expect(again?.fence.runId).toBe(run.id);
      expect(again?.fence.leaseOwner).not.toBe(run.fence.leaseOwner);
      // The old loop of this backend, which was stuck, is refused.
      await expect(p.runs.heartbeat(run.fence)).rejects.toBeInstanceOf(
        LeaseLost,
      );
      await expect(
        p.runs.recordUsage(run.fence, {
          stepsUsed: 1,
          toolCallsUsed: 0,
          elapsedSeconds: 1,
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
      await expect(
        p.runs.transition(run.id, 'completed', {
          leaseOwner: run.fence.leaseOwner,
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
      await expect(p.runs.heartbeat(again!.fence)).resolves.toEqual({
        cancelRequested: false,
      });
    });

    it('refuses the backend that holds a live lease when it asks again', async () => {
      const run = await p.runs.start(sessionId);
      expect(await p.runs.acquireLease(run.id)).toBeUndefined();
      expect((await p.runs.get(run.id)).leaseOwner).toBe(run.leaseOwner);
      await expect(p.runs.heartbeat(run.fence)).resolves.toBeDefined();
    });

    it('lets only one of several calls of the same backend at the same time take a run that waits', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'waiting_approval');
      const results = await Promise.all(
        Array.from({ length: 4 }, () => p.runs.acquireLease(run.id)),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('resumes a run that waits for an approval, for one of several callers at the same time', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'waiting_approval');
      const results = await Promise.all(
        [p.runs, p.newRuns(), p.newRuns(), p.newRuns()].map(runs =>
          runs.acquireLease(run.id),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      const held = await p.runs.get(run.id);
      expect(held.status).toBe('running');
      expect(results.find(Boolean)?.fence.leaseOwner).toBe(held.leaseOwner);
    });

    it('refuses a run that has ended', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'failed', { endReason: 'error' });
      expect(await p.runs.acquireLease(run.id)).toBeUndefined();
    });
  });

  describe('transition with requireAllRead (IN-11)', () => {
    const insert = (runId: string, text = 'also') =>
      p.items.append(
        sessionId,
        [{ kind: 'user_message', text, delivery: 'inserted' }],
        { runId, leaseOwner: '' },
      );

    async function runWithAnswer() {
      const run = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [{ kind: 'user_message', text: 'go' }],
        run.fence,
      );
      await p.items.append(
        sessionId,
        [{ kind: 'agent_message', text: 'done', readUpToSeq: 1 }],
        run.fence,
      );
      return run;
    }

    it('ends the run when every message is read', async () => {
      const run = await runWithAnswer();
      const ended = await p.runs.transition(run.id, 'completed', {
        leaseOwner: run.fence.leaseOwner,
        requireAllRead: true,
      });
      expect(ended.status).toBe('completed');
    });

    it('refuses with UnreadMessages when a message was inserted after what the model read, and leaves the run, its lease and its session as they were', async () => {
      const run = await runWithAnswer();
      await insert(run.id);
      await expect(
        p.runs.transition(run.id, 'completed', {
          leaseOwner: run.fence.leaseOwner,
          requireAllRead: true,
        }),
      ).rejects.toBeInstanceOf(UnreadMessages);
      const row = await p.knex('runs').where({ id: run.id }).first();
      expect(row).toMatchObject({
        status: 'running',
        lease_owner: run.fence.leaseOwner,
        active_session_id: sessionId,
        ended_at: null,
      });
    });

    it('ends the run once a model call has read the message', async () => {
      const run = await runWithAnswer();
      await insert(run.id);
      await p.items.append(
        sessionId,
        [{ kind: 'agent_message', text: 'read it', readUpToSeq: 3 }],
        run.fence,
      );
      const ended = await p.runs.transition(run.id, 'completed', {
        leaseOwner: run.fence.leaseOwner,
        requireAllRead: true,
      });
      expect(ended.status).toBe('completed');
    });

    it('does not look at the log without the option, so a run that ends in another way leaves unread messages (IN-12)', async () => {
      const run = await runWithAnswer();
      await insert(run.id);
      const ended = await p.runs.transition(run.id, 'completed', {
        leaseOwner: run.fence.leaseOwner,
        endReason: 'max_steps',
      });
      expect(ended.status).toBe('completed');
    });

    it('does not count the messages of an earlier run of the session', async () => {
      const first = await runWithAnswer();
      await insert(first.id);
      await p.runs.transition(first.id, 'completed', {
        leaseOwner: first.fence.leaseOwner,
        endReason: 'max_steps',
      });
      const second = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [{ kind: 'user_message', text: 'next' }],
        second.fence,
      );
      await p.items.append(
        sessionId,
        [{ kind: 'agent_message', text: 'ok', readUpToSeq: 4 }],
        second.fence,
      );
      const ended = await p.runs.transition(second.id, 'completed', {
        leaseOwner: second.fence.leaseOwner,
        requireAllRead: true,
      });
      expect(ended.status).toBe('completed');
    });

    it('checks the lease before the log', async () => {
      const run = await runWithAnswer();
      await insert(run.id);
      await expect(
        p.runs.transition(run.id, 'completed', {
          leaseOwner: 'someone-else',
          requireAllRead: true,
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
    });
  });

  describe('transition', () => {
    it('ends the run: status, reason, time, and no lease or active session', async () => {
      const run = await p.runs.start(sessionId);
      p.clock.advance(5);
      const ended = await p.runs.transition(run.id, 'completed', {
        leaseOwner: run.fence.leaseOwner,
        endReason: 'done',
      });
      expect(ended).toMatchObject({
        status: 'completed',
        endReason: 'done',
        endedAt: '2026-01-01T00:00:05.000Z',
      });
      expect(ended.leaseOwner).toBeUndefined();
      expect(ended.leaseExpiresAt).toBeUndefined();
      const row = await p.knex('runs').where({ id: run.id }).first();
      expect(row.active_session_id).toBeNull();
      expect(await p.runs.findActive(sessionId)).toBeUndefined();
    });

    it('keeps the run active while it waits for an approval, without a lease', async () => {
      const run = await p.runs.start(sessionId);
      const waiting = await p.runs.transition(run.id, 'waiting_approval');
      expect(waiting.status).toBe('waiting_approval');
      expect(waiting.leaseOwner).toBeUndefined();
      expect(await p.runs.findActive(sessionId)).toMatchObject({ id: run.id });
    });

    it('throws LeaseLost when the owner given does not hold the run', async () => {
      const run = await p.runs.start(sessionId);
      await expect(
        p.runs.transition(run.id, 'completed', { leaseOwner: 'backend-b' }),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect((await p.runs.get(run.id)).status).toBe('running');
    });

    it('refuses a change the status does not allow', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'completed');
      await expect(
        p.runs.transition(run.id, 'cancelled'),
      ).rejects.toMatchObject({ code: 'INVALID_RUN_TRANSITION' });
    });

    it('with from, changes the run only while it is in that status', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'waiting_approval');
      // A decision resumes the run on another backend after it was read.
      const resumed = await p.newRuns().acquireLease(run.id);
      expect(resumed).toBeDefined();

      await expect(
        p.runs.transition(run.id, 'cancelled', {
          from: 'waiting_approval',
          endReason: 'user',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_RUN_TRANSITION' });
      const row = await p.knex('runs').where({ id: run.id }).first();
      expect(row).toMatchObject({
        status: 'running',
        lease_owner: resumed!.fence.leaseOwner,
        active_session_id: sessionId,
        end_reason: null,
        ended_at: null,
      });

      await p.runs.transition(run.id, 'waiting_approval', {
        leaseOwner: resumed!.fence.leaseOwner,
      });
      await expect(
        p.runs.transition(run.id, 'cancelled', {
          from: 'waiting_approval',
          endReason: 'user',
        }),
      ).resolves.toMatchObject({ status: 'cancelled', endReason: 'user' });
    });

    it('throws RunNotFound for a run that does not exist', async () => {
      await expect(
        p.runs.transition('nope', 'completed'),
      ).rejects.toBeInstanceOf(RunNotFound);
      await expect(p.runs.get('nope')).rejects.toBeInstanceOf(RunNotFound);
    });
  });

  describe('listBySession', () => {
    it('lists every run of the session, the oldest first, and none of another session', async () => {
      const first = await p.runs.start(sessionId);
      await p.runs.transition(first.id, 'completed');
      p.clock.advance(5);
      const second = await p.runs.start(sessionId);
      const other = (await p.sessions.create(NEW_SESSION)).id;
      await p.runs.start(other);

      const runs = await p.runs.listBySession(sessionId);

      expect(runs.map(run => [run.id, run.status])).toEqual([
        [first.id, 'completed'],
        [second.id, 'running'],
      ]);
      expect(await p.runs.listBySession('nope')).toEqual([]);
    });
  });

  describe('hasOtherNormalEnd', () => {
    it('is true only for another conversation run that completed with no end reason, ignoring tool-only runs', async () => {
      const failed = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [{ kind: 'user_message', text: 'failed turn' }],
        failed.fence,
      );
      await p.runs.transition(failed.id, 'failed', { endReason: 'error' });
      expect(await p.runs.hasOtherNormalEnd(sessionId, 'later')).toBe(false);

      // Tool-only direct-start run that completed without user_message / agent_message.
      const directStart = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [
          {
            kind: 'tool_call',
            callId: 'c1',
            toolId: 'demo:start',
            input: {},
            schemaHash: 'h1',
            policy: 'ask',
            readOnly: false,
            step: 0,
            position: 0,
          },
          {
            kind: 'tool_result',
            callId: 'c1',
            status: 'error',
            message: 'dispatch failed',
          },
        ],
        directStart.fence,
      );
      await p.runs.transition(directStart.id, 'completed');
      expect(await p.runs.hasOtherNormalEnd(sessionId, 'later')).toBe(false);

      const normal = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [{ kind: 'user_message', text: 'hello' }],
        normal.fence,
      );
      await p.runs.transition(normal.id, 'completed');
      expect(await p.runs.hasOtherNormalEnd(sessionId, normal.id)).toBe(false);
      expect(await p.runs.hasOtherNormalEnd(sessionId, 'later')).toBe(true);

      const limited = await p.runs.start(sessionId);
      await p.items.append(
        sessionId,
        [{ kind: 'user_message', text: 'limited' }],
        limited.fence,
      );
      await p.runs.transition(limited.id, 'completed', {
        endReason: 'max_steps',
      });
      expect(await p.runs.hasOtherNormalEnd(sessionId, limited.id)).toBe(true);
    });
  });

  describe('requestCancel', () => {
    it('is false for a run that has ended', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'completed');
      expect(await p.runs.requestCancel(run.id)).toBe(false);
      expect((await p.runs.get(run.id)).cancelRequested).toBe(false);
    });
  });

  describe('expireStale (H-04)', () => {
    it('marks the running runs whose lease has run out as expired, and frees the session', async () => {
      const stale = await p.runs.start(sessionId);
      const otherSession = await p.sessions.create(NEW_SESSION);
      p.clock.advance(20);
      const alive = await p.runs.start(otherSession.id);
      p.clock.advance(15);
      expect(await p.runs.expireStale()).toEqual([stale.id]);
      expect(await p.runs.get(stale.id)).toMatchObject({
        status: 'expired',
        endReason: 'lease_expired',
      });
      expect((await p.runs.get(alive.id)).status).toBe('running');
      await expect(p.runs.start(sessionId)).resolves.toBeDefined();
      expect(await p.runs.expireStale()).toEqual([]);
    });

    it('leaves a run that waits for an approval alone within approvalTimeoutSeconds, then expires it afterwards', async () => {
      const run = await p.runs.start(sessionId);
      await p.runs.transition(run.id, 'waiting_approval');
      p.clock.advance(86400);
      expect(await p.runs.expireStale()).toEqual([]);
      expect((await p.runs.get(run.id)).status).toBe('waiting_approval');

      p.clock.advance(1);
      expect(await p.runs.expireStale()).toEqual([run.id]);
      expect(await p.runs.get(run.id)).toMatchObject({
        status: 'expired',
        endReason: 'approval_timeout',
      });
      expect(await p.runs.findActive(sessionId)).toBeUndefined();
      // Session slot is freed.
      await expect(p.runs.start(sessionId)).resolves.toBeDefined();
    });

    it('respects a configured approvalTimeoutSeconds and resets waiting_since on resume', async () => {
      const repo = p.newRuns(30, { approvalTimeoutSeconds: 60 });
      const run = await repo.start(sessionId);
      p.clock.advance(10);
      await repo.transition(run.id, 'waiting_approval');

      // Resumed before timeout: waiting_since is cleared.
      p.clock.advance(50);
      const resumed = await repo.acquireLease(run.id);
      expect(resumed).toBeDefined();
      expect(
        (await p.knex('runs').where({ id: run.id }).first()).waiting_since,
      ).toBeNull();

      // Enters waiting_approval a second time and gets a fresh 60s window.
      await repo.transition(run.id, 'waiting_approval', {
        leaseOwner: resumed!.fence.leaseOwner,
      });
      p.clock.advance(60);
      expect(await repo.expireStale()).toEqual([]);
      p.clock.advance(1);
      expect(await repo.expireStale()).toEqual([run.id]);
      expect(await repo.get(run.id)).toMatchObject({
        status: 'expired',
        endReason: 'approval_timeout',
      });
    });

    it('falls back to started_at when a pre-migration waiting_approval row has null waiting_since', async () => {
      const repo = p.newRuns(30, { approvalTimeoutSeconds: 60 });
      const run = await repo.start(sessionId);
      await repo.transition(run.id, 'waiting_approval');
      await p
        .knex('runs')
        .where({ id: run.id })
        .update({ waiting_since: null });

      p.clock.advance(61);
      expect(await repo.expireStale()).toEqual([run.id]);
      expect(await repo.get(run.id)).toMatchObject({
        status: 'expired',
        endReason: 'approval_timeout',
      });
    });

    it('skips expiring a waiting_approval run whose pending calls were just decided within the window', async () => {
      const repo = p.newRuns(30, { approvalTimeoutSeconds: 60 });
      const run = await repo.start(sessionId);
      await p.items.append(
        sessionId,
        [
          {
            kind: 'tool_call',
            callId: 'c1',
            toolId: 'demo:write',
            input: {},
            schemaHash: 'h',
            policy: 'ask',
            readOnly: false,
            step: 1,
            position: 0,
          },
        ],
        run.fence,
      );
      await repo.transition(run.id, 'waiting_approval', {
        leaseOwner: run.fence.leaseOwner,
      });

      // Right after the timeout boundary, the user approves c1 before acquireLease runs.
      p.clock.advance(61);
      await p.items.append(
        sessionId,
        [
          {
            kind: 'approval',
            callId: 'c1',
            decision: 'allow',
            decidedBy: 'user:default/jane',
          },
        ],
        { runId: run.id, leaseOwner: '' },
      );

      // expireStale sees the fresh decision and leaves the run for acquireLease.
      expect(await repo.expireStale()).toEqual([]);
      expect((await repo.get(run.id)).status).toBe('waiting_approval');
      expect(await repo.acquireLease(run.id)).toBeDefined();
    });

    it('expires a multi-call waiting_approval run if another call is still undecided', async () => {
      const repo = p.newRuns(30, { approvalTimeoutSeconds: 60 });
      const run = await repo.start(sessionId);
      await p.items.append(
        sessionId,
        [
          {
            kind: 'tool_call',
            callId: 'c1',
            toolId: 'demo:write',
            input: {},
            schemaHash: 'h',
            policy: 'ask',
            readOnly: false,
            step: 1,
            position: 0,
          },
          {
            kind: 'tool_call',
            callId: 'c2',
            toolId: 'demo:write',
            input: {},
            schemaHash: 'h',
            policy: 'ask',
            readOnly: false,
            step: 1,
            position: 1,
          },
        ],
        run.fence,
      );
      await repo.transition(run.id, 'waiting_approval', {
        leaseOwner: run.fence.leaseOwner,
      });

      p.clock.advance(61);
      await p.items.append(
        sessionId,
        [
          {
            kind: 'approval',
            callId: 'c1',
            decision: 'allow',
            decidedBy: 'user:default/jane',
          },
        ],
        { runId: run.id, leaseOwner: '' },
      );

      expect(await repo.expireStale()).toEqual([run.id]);
      expect(await repo.get(run.id)).toMatchObject({
        status: 'expired',
        endReason: 'approval_timeout',
      });
    });
  });
});
