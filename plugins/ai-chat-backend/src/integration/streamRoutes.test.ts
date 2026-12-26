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

import {
  callTool,
  say,
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { UIMessage } from 'ai';
import request from 'supertest';
import {
  parseSse,
  readMessage,
} from '../adapters/http/__testUtils__/uiMessageStream';
import { until } from './__testUtils__';
import {
  httpRoutes,
  JANE,
  MALLORY,
  principal,
  type World,
  write,
} from './__testUtils__/httpRoutes';

describe('the HTTP routes', () => {
  let world: World;
  const { app, as, backend, listen, newSession, send, statusOf, waiting } =
    httpRoutes(created => {
      world = created;
    });

  describe('GET /sessions/:id/stream', () => {
    it('answers 204 when the run is not running: no run, a run that waits for an approval, a run that ended', async () => {
      const b = backend([[say('Hello')], [write()]]);
      const id = await newSession(b);
      const follow = () =>
        statusOf(as(JANE, request(b.app).get(`/sessions/${id}/stream`)));
      const statuses = [await follow()];
      await send(b, id).expect(200);
      statuses.push(await follow());
      await waiting(b, id);
      statuses.push(await follow());
      expect(statuses).toEqual([204, 204, 204]);
    });

    it('answers 404 for another user, 400 for a bad afterSeq', async () => {
      const b = backend([]);
      const id = await newSession(b);
      expect([
        await statusOf(
          as(MALLORY, request(b.app).get(`/sessions/${id}/stream`)),
        ),
        await statusOf(
          as(JANE, request(b.app).get(`/sessions/${id}/stream?afterSeq=x`)),
        ),
      ]).toEqual([404, 400]);
    });

    it('sends a client that joins a run under way the run from its first item with the same message id, then what comes next (A-07)', async () => {
      const b = backend([
        [say('Let me check.'), callTool('m1', 'demo:read', { name: 'x' })],
        waitForAbort,
      ]);
      const base = await listen(b.app);
      const id = await newSession(b);

      // The first client starts the run, sees the start of it and goes away.
      const abort = new AbortController();
      const first = await fetch(`${base}/sessions/${id}/runs`, {
        method: 'POST',
        headers: { Authorization: JANE, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'go' }),
        signal: abort.signal,
      });
      const firstReader = first.body!.getReader();
      let firstText = '';
      while (!firstText.includes('tool-output-available')) {
        const { done, value } = await firstReader.read();
        if (done) break;
        firstText += new TextDecoder().decode(value);
      }
      abort.abort();
      const run = await world.knex('runs').first();
      // The run goes on without the client (A-06).
      expect((await world.runRow(run.id)).status).toBe('running');

      const second = await fetch(`${base}/sessions/${id}/stream`, {
        headers: { Authorization: JANE },
      });
      expect(second.status).toBe(200);
      expect(second.headers.get('x-vercel-ai-ui-message-stream')).toBe('v1');
      const reader = second.body!.getReader();
      let text = '';
      const readUntil = async (mark: string) => {
        while (!text.includes(mark)) {
          const { done, value } = await reader.read();
          if (done) break;
          text += new TextDecoder().decode(value);
        }
      };
      await readUntil('tool-output-available');
      await as(
        JANE,
        request(b.app).post(`/sessions/${id}/runs/${run.id}/cancel`),
      ).expect(202);
      await readUntil('[DONE]');

      const chunks = await parseSse(text);
      const first1 = chunks[0] as any;
      expect(first1).toEqual({ type: 'start', messageId: `run_${run.id}` });
      expect(chunks[1]).toMatchObject({
        type: 'data-run',
        data: { status: 'running' },
      });
      // From the first item of the run: its user message is in the replay.
      expect(
        chunks
          .filter(c => c.type === 'data-item')
          .map(c => (c as any).data.kind),
      ).toEqual(['user_message', 'agent_message', 'tool_call', 'tool_result']);
      expect(chunks.map(c => c.type).slice(-2)).toEqual(['data-run', 'abort']);
      const message: UIMessage = await readMessage(
        chunks.filter(c => c.type !== 'abort'),
      );
      expect(message.parts[1]).toEqual({
        type: 'text',
        text: 'Let me check.',
        state: 'done',
      });
      expect(message.parts[2]).toMatchObject({
        type: 'tool-demo:read',
        state: 'output-available',
      });
    });

    it('leaves out the items up to afterSeq, and the live events of those items do not come back', async () => {
      const b = backend([
        [say('Let me check.'), callTool('m1', 'demo:read', { name: 'x' })],
        waitForAbort,
      ]);
      const base = await listen(b.app);
      const id = await newSession(b);
      const handle = await b.useCases.sendMessage.execute({
        principal: await principal(JANE),
        sessionId: id,
        text: 'go',
      });
      await until(async () => (await world.items.read(id)).length >= 4);
      const response = await fetch(`${base}/sessions/${id}/stream?afterSeq=3`, {
        headers: { Authorization: JANE },
      });
      await as(
        JANE,
        request(b.app).post(`/sessions/${id}/runs/${handle.runId}/cancel`),
      ).expect(202);
      const chunks = await parseSse(await response.text());
      expect(
        chunks
          .filter(c => c.type === 'data-item')
          .map(c => (c as any).data.seq),
      ).toEqual([4]);
    });

    it('resumes mid-text streaming through supervisor, FollowSession and controller with one text part and no duplicate', async () => {
      let markPaused!: () => void;
      const paused = new Promise<void>(resolve => {
        markPaused = resolve;
      });
      let releaseRest!: () => void;
      const rest = new Promise<void>(resolve => {
        releaseRest = resolve;
      });

      const b = backend([], {
        model: {
          capabilities: { parallelToolCalls: false, images: false },
          async *stream() {
            yield say('Hel');
            markPaused();
            await rest;
            yield say('lo');
          },
        },
      });
      const base = await listen(b.app);
      const id = await newSession(b);

      const abort = new AbortController();
      const first = await fetch(`${base}/sessions/${id}/runs`, {
        method: 'POST',
        headers: { Authorization: JANE, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'go' }),
        signal: abort.signal,
      });
      await paused;
      const firstReader = first.body!.getReader();
      let firstText = '';
      while (!firstText.includes('Hel')) {
        const { done, value } = await firstReader.read();
        if (done) break;
        firstText += new TextDecoder().decode(value);
      }
      abort.abort();

      const second = await fetch(`${base}/sessions/${id}/stream`, {
        headers: { Authorization: JANE },
      });
      expect(second.status).toBe(200);
      const secondReader = second.body!.getReader();
      const decoder = new TextDecoder();
      let secondText = '';
      while (!secondText.includes('Hel')) {
        const { done, value } = await secondReader.read();
        if (done) break;
        secondText += decoder.decode(value, { stream: true });
      }
      releaseRest();
      for (;;) {
        const { done, value } = await secondReader.read();
        if (done) break;
        secondText += decoder.decode(value, { stream: true });
      }

      const chunks = await parseSse(secondText);
      const message = await readMessage(chunks);
      expect(message.parts.filter(p => p.type === 'text')).toEqual([
        { type: 'text', text: 'Hello', state: 'done' },
      ]);
      expect(chunks.filter(c => c.type === 'text-delta')).toHaveLength(2);
    });
  });

  describe('the stream on the wire', () => {
    const blocked = () =>
      backend([
        [say('Working'), callTool('m1', 'demo:read', { name: 'x' })],
        waitForAbort,
      ]);

    /** Starts a run over HTTP and reads the body as it arrives. */
    async function startRun(
      b: ReturnType<typeof backend>,
      base: string,
      headers: Record<string, string> = {},
    ) {
      const id = await newSession(b);
      const response = await fetch(`${base}/sessions/${id}/runs`, {
        method: 'POST',
        headers: {
          Authorization: JANE,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ text: 'go' }),
      });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let text = '';
      return {
        id,
        response,
        get text() {
          return text;
        },
        async readUntil(mark: string) {
          while (!text.includes(mark)) {
            const { done, value } = await reader.read();
            if (done) break;
            text += decoder.decode(value, { stream: true });
          }
        },
      };
    }

    it('is not compressed or held back by the compression of the backend: the first events arrive while the run is still going', async () => {
      const b = blocked();
      const base = await listen(app(b, { compression: true }));
      const run = await startRun(b, base, {
        'Accept-Encoding': 'gzip, deflate',
      });
      expect(run.response.headers.get('content-encoding')).toBeNull();
      expect(run.response.headers.get('cache-control')).toBe(
        'no-cache, no-transform',
      );
      // The run is stuck in its second step, so this arrives before the end.
      await run.readUntil('tool-output-available');
      expect(run.text).not.toContain('[DONE]');
      const row = await world.knex('runs').first();
      await as(
        JANE,
        request(b.app).post(`/sessions/${run.id}/runs/${row.id}/cancel`),
      ).expect(202);
      await run.readUntil('[DONE]');
      expect((await parseSse(run.text)).map(c => c.type)).toContain('abort');
    });

    it('writes a comment line while the stream is idle, and the parser of the SDK skips it', async () => {
      const b = blocked();
      const base = await listen(app(b, { keepAliveMs: 20 }));
      const run = await startRun(b, base);
      await run.readUntil(': keep-alive\n\n');
      expect(run.text).toContain(': keep-alive\n\n');
      const row = await world.knex('runs').first();
      await as(
        JANE,
        request(b.app).post(`/sessions/${run.id}/runs/${row.id}/cancel`),
      ).expect(202);
      await run.readUntil('[DONE]');
      const chunks = await parseSse(run.text);
      expect(chunks.every(c => typeof c.type === 'string')).toBe(true);
      expect(chunks[chunks.length - 1]).toMatchObject({ type: 'abort' });
    });

    it('stops the timer when the stream ends', async () => {
      const created: unknown[] = [];
      const cleared: unknown[] = [];
      const set = jest.spyOn(global, 'setInterval');
      const clear = jest.spyOn(global, 'clearInterval');
      try {
        const b = backend([[say('Hi')]]);
        const id = await newSession(b);
        const res = await send(b, id).expect(200);
        await parseSse(res.text);
        // The stream can end before the supervisor names the session; the
        // loop's timer is cleared when that finishes.
        await until(() => {
          const made = set.mock.results.map(r => r.value);
          const gone = clear.mock.calls.map(c => c[0]);
          return made.length >= 2 && made.every(timer => gone.includes(timer));
        });
        created.push(...set.mock.results.map(r => r.value));
        cleared.push(...clear.mock.calls.map(c => c[0]));
      } finally {
        set.mockRestore();
        clear.mockRestore();
      }
      // The keep-alive timer and the one of the supervisor: none is left.
      expect(created.length).toBeGreaterThanOrEqual(2);
      for (const timer of created) expect(cleared).toContain(timer);
    });
  });
});
