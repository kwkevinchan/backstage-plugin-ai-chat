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

import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { LanguageModel } from 'ai';
import { UiMessageStreamPresenter } from '../adapters/http/presenters/uiMessageStream';
import { AiSdkModelClient } from '../adapters/model/AiSdkModelClient';
import {
  anthropicFactory,
  googleFactory,
  openaiFactory,
} from '../adapters/model/builtInProviders';
import { openaiCompatibleFactory } from '../adapters/model/openaiCompatible';
import { createWorld, drain, janeFresh } from './__testUtils__';

const CUT_OFF = 'The answer was cut off, so this call did not run.';

const sse = (chunks: unknown[]) =>
  `${chunks
    .map(chunk => `data: ${JSON.stringify(chunk)}\n\n`)
    .join('')}data: [DONE]\n\n`;

const chatText = (content: string) => ({
  choices: [{ index: 0, delta: { content } }],
});
const chatFinish = (reason: string) => ({
  choices: [{ index: 0, delta: {}, finish_reason: reason }],
});

type Answer = { status?: number; type?: string; body: string };

async function startServer(answer: () => Answer | Promise<Answer>) {
  const requests: string[] = [];
  const sockets = new Set<Socket>();
  let opened: () => void = () => {};
  const ready = new Promise<void>(resolve => {
    opened = resolve;
  });
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(part as Buffer);
    requests.push(
      `${req.method} ${req.url} ${Buffer.concat(chunks).toString()}`,
    );
    opened();
    const body = await answer();
    res.writeHead(body.status ?? 200, {
      'Content-Type': body.type ?? 'text/event-stream',
    });
    res.end(body.body);
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    ready,
    close: () =>
      new Promise<void>(resolve => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function modelClient(model: LanguageModel, provider: string) {
  return new AiSdkModelClient(model, {
    provider,
    images: false,
    timeoutMs: 8000,
    reportUsage: false,
  });
}

const anthropicStart = {
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    content: [],
    model: 'claude-3-5-haiku-latest',
    stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  },
};

describe('model failure and truncation through a run', () => {
  let world: Awaited<ReturnType<typeof createWorld>>;
  let shutdown: (() => Promise<void>) | undefined;
  let closeServer: (() => Promise<void>) | undefined;

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    await shutdown?.();
    shutdown = undefined;
    await closeServer?.();
    closeServer = undefined;
    await world.cleanup();
  });

  async function send(model: LanguageModel, provider: string) {
    const host = world.backend([], { model: modelClient(model, provider) });
    shutdown = () => host.supervisor.shutdown(0);
    const session = await world.newSession(janeFresh);
    const handle = await host.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'hi',
    });
    const events = await drain(handle);
    const row = await world.runRow(handle.runId);
    const items = await world.items.read(session.id);
    const presenter = new UiMessageStreamPresenter({ runId: handle.runId });
    const chunks = [
      ...events.flatMap(event => presenter.present(event)),
      ...presenter.close(),
    ];
    return { host, session, handle, events, row, items, chunks };
  }

  it.each([
    [
      'openai',
      (origin: string) =>
        openaiFactory({
          model: 'gpt-4o-mini',
          baseUrl: `${origin}/v1`,
          apiKey: 'k',
        }),
      sse([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { type: 'message', id: 'item_1' },
        },
        {
          type: 'response.output_text.delta',
          item_id: 'item_1',
          delta: 'Hi',
        },
      ]),
    ],
    [
      'google',
      (origin: string) =>
        googleFactory({
          model: 'gemini-2.0-flash',
          baseUrl: origin,
          apiKey: 'k',
        }),
      sse([{ candidates: [{ content: { parts: [{ text: 'Hi' }] } }] }]),
    ],
    [
      'anthropic',
      (origin: string) =>
        anthropicFactory({
          model: 'claude-3-5-haiku-latest',
          baseUrl: origin,
          apiKey: 'k',
        }),
      sse([
        anthropicStart,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Hi' },
        },
        { type: 'content_block_stop', index: 0 },
      ]),
    ],
  ] as const)(
    '%s closes after text with no finish: the run fails as model_interrupted',
    async (_name, factory, body) => {
      const server = await startServer(async () => ({ body }));
      closeServer = server.close;
      const { row, items, events } = await send(factory(server.origin), _name);
      expect(row).toMatchObject({
        status: 'failed',
        end_reason: 'model_interrupted',
      });
      expect(items.map(item => item.kind)).toEqual(['user_message']);
      expect(events.at(-1)).toMatchObject({
        type: 'run.ended',
        outcome: { status: 'failed', reason: 'interrupted' },
      });
    },
  );

  it('fails when anthropic closes with no output and no message_stop', async () => {
    const server = await startServer(async () => ({
      body: sse([
        {
          ...anthropicStart,
          message: {
            ...anthropicStart.message,
            usage: { input_tokens: 1, output_tokens: 0 },
          },
        },
      ]),
    }));
    closeServer = server.close;
    const { row } = await send(
      anthropicFactory({
        model: 'claude-3-5-haiku-latest',
        baseUrl: server.origin,
        apiKey: 'k',
      }),
      'anthropic',
    );
    expect(row).toMatchObject({
      status: 'failed',
      end_reason: 'model_interrupted',
    });
  });

  it('keeps a complete content-filter answer and does not title the session', async () => {
    const server = await startServer(async () => ({
      body: sse([
        anthropicStart,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'I cannot help with that.' },
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: 'refusal' },
          usage: { output_tokens: 6 },
        },
        { type: 'message_stop' },
      ]),
    }));
    closeServer = server.close;
    const { row, items, session, host } = await send(
      anthropicFactory({
        model: 'claude-3-5-haiku-latest',
        baseUrl: server.origin,
        apiKey: 'k',
      }),
      'anthropic',
    );
    expect(row).toMatchObject({
      status: 'completed',
      end_reason: 'content_filter',
    });
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: 'agent_message',
        text: 'I cannot help with that.',
      }),
    );
    expect(server.requests).toHaveLength(1);
    const view = await host.useCases.getSession.execute({
      principal: janeFresh,
      sessionId: session.id,
    });
    expect(view.session.title).toBeFalsy();
  });

  it('keeps text cut off by length, pauses the queue, and skips the title', async () => {
    let release: (body: string) => void = () => {};
    const body = new Promise<string>(resolve => {
      release = resolve;
    });
    const server = await startServer(async () => ({ body: await body }));
    closeServer = server.close;
    const model = modelClient(
      openaiCompatibleFactory({
        model: 'm',
        baseUrl: `${server.origin}/v1`,
        apiKey: 'k',
      }),
      'openai-compatible',
    );
    const host = world.backend([], { model });
    shutdown = () => host.supervisor.shutdown(0);
    const session = await world.newSession(janeFresh);
    const handle = await host.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'hi',
    });
    await server.ready;
    await host.useCases.queueMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'later',
    });
    release(sse([chatText('Cut off here.'), chatFinish('length')]));
    const events = await drain(handle);
    const row = await world.runRow(handle.runId);
    expect(row).toMatchObject({
      status: 'completed',
      end_reason: 'output_limit',
    });
    const items = await world.items.read(session.id);
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'agent_message', text: 'Cut off here.' }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'queue.state',
        paused: true,
        pausedReason: 'run_not_completed',
      }),
    );
    expect(server.requests).toHaveLength(1);
    const view = await host.useCases.getSession.execute({
      principal: janeFresh,
      sessionId: session.id,
    });
    expect(view.queue).toMatchObject({ paused: true });
    expect(view.queue.items).toHaveLength(1);
    expect(view.session.title).toBeFalsy();
  });

  it('does not run or ask approval for a tool call cut off by length', async () => {
    const server = await startServer(async () => ({
      body: sse([
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'demo_read', arguments: '{"name":"x"}' },
                  },
                ],
              },
            },
          ],
        },
        chatFinish('length'),
      ]),
    }));
    closeServer = server.close;
    const { row, items, events } = await send(
      openaiCompatibleFactory({
        model: 'm',
        baseUrl: `${server.origin}/v1`,
        apiKey: 'k',
      }),
      'openai-compatible',
    );
    expect(row).toMatchObject({
      status: 'completed',
      end_reason: 'output_limit',
    });
    expect(world.actions.invocations).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'completed', endReason: 'output_limit' },
    });
    expect(items.filter(item => item.kind === 'tool_result')).toEqual([
      expect.objectContaining({ status: 'invalid', message: CUT_OFF }),
    ]);
  });

  it('does not put the model server body in the stream or the log', async () => {
    const server = await startServer(async () => ({
      status: 401,
      type: 'application/json',
      body: '{"error":"SECRET-BODY-XYZ refused"}',
    }));
    closeServer = server.close;
    const { row, events, chunks, host } = await send(
      openaiCompatibleFactory({
        model: 'm',
        baseUrl: `${server.origin}/v1`,
        apiKey: 'k',
      }),
      'openai-compatible',
    );
    expect(row).toMatchObject({
      status: 'failed',
      end_reason: 'model_rejected',
    });
    const logged = ['error', 'warn', 'info'].flatMap(
      level =>
        (host.logger[level as 'error'] as { mock?: { calls: unknown[] } }).mock
          ?.calls ?? [],
    );
    for (const text of [
      JSON.stringify(events),
      JSON.stringify(chunks),
      JSON.stringify(logged),
    ]) {
      expect(text).not.toContain('SECRET-BODY-XYZ');
    }
    expect(chunks.at(-1)).toEqual({
      type: 'error',
      errorText:
        'The model server refused the request. If it happens again, contact your administrator.',
    });
  });
});
