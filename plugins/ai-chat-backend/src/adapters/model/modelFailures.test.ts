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
import type {
  ModelChunk,
  ModelFailureReason,
  ModelInput,
} from '@kwkevinchan/ai-chat-harness';
import { AiSdkModelClient } from './AiSdkModelClient';
import { ModelRequestError, retryAfterMsOf } from './errors';
import { openaiCompatibleFactory } from './openaiCompatible';

const input: ModelInput = {
  system: 'sys',
  tools: [],
  messages: [{ role: 'user', content: 'hi' }],
};
const signal = new AbortController().signal;

const textDelta = (content: string) => ({
  choices: [{ index: 0, delta: { content } }],
});
const finish = (reason: string) => ({
  choices: [{ index: 0, delta: {}, finish_reason: reason }],
});

/** SSE lines. Does not invent a finish reason. */
function sse(chunks: unknown[], done = true): string {
  const lines = chunks.map(chunk =>
    typeof chunk === 'string'
      ? `data: ${chunk}\n\n`
      : `data: ${JSON.stringify(chunk)}\n\n`,
  );
  if (done) lines.push('data: [DONE]\n\n');
  return lines.join('');
}

type Reply = {
  status?: number;
  type?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Accept the request and never answer. */
  hang?: boolean;
  /** Write the body, wait, then close the socket. */
  destroyAfterMs?: number;
};

function clientOf(baseUrl: string, timeoutMs = 5000) {
  return new AiSdkModelClient(
    openaiCompatibleFactory({
      model: 'test-model',
      baseUrl,
      apiKey: 'secret-key',
    }),
    { images: false, timeoutMs, reportUsage: false },
  );
}

async function serve(reply: Reply) {
  const sockets = new Set<Socket>();
  const server: Server = createServer(async (req, res) => {
    for await (const _part of req) {
      /* drain the request body */
    }
    if (reply.hang) return;
    res.writeHead(reply.status ?? 200, {
      'Content-Type': reply.type ?? 'text/event-stream',
      ...reply.headers,
    });
    if (reply.destroyAfterMs !== undefined) {
      res.write(reply.body ?? '');
      await new Promise(resolve => setTimeout(resolve, reply.destroyAfterMs));
      res.destroy();
      return;
    }
    res.end(reply.body ?? '');
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise<void>(resolve => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

async function take(baseUrl: string, timeoutMs = 5000) {
  const chunks: ModelChunk[] = [];
  try {
    for await (const chunk of clientOf(baseUrl, timeoutMs).stream(input, {
      signal,
      sessionId: 'session-1',
    })) {
      chunks.push(chunk);
    }
    return { chunks };
  } catch (error) {
    return { chunks, error };
  }
}

function expectReason(
  error: unknown,
  reason: ModelFailureReason,
  status: number | undefined,
) {
  expect(error).toBeInstanceOf(ModelRequestError);
  const failure = error as ModelRequestError;
  expect(failure.reason).toBe(reason);
  expect(failure.status).toBe(status);
  return failure;
}

describe('openai-compatible model failures', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('classifies a refused connection as unreachable, with no status', async () => {
    const port = await closedPort();
    const { error } = await take(`http://127.0.0.1:${port}/v1`);
    const failure = expectReason(error, 'unreachable', undefined);
    expect(failure.message).toBe('Could not reach the model server.');
    expect(JSON.stringify(failure)).not.toContain('secret-key');
  });

  it('classifies the adapter timeout as timeout, with no status', async () => {
    const server = await serve({ hang: true });
    close = server.close;
    const { error } = await take(server.url, 50);
    expectReason(error, 'timeout', undefined);
  });

  it.each([
    [429, 'rate_limited'],
    [503, 'server_error'],
    [409, 'server_error'],
    [401, 'rejected'],
  ] as const)(
    'classifies HTTP %s as %s and keeps the status',
    async (status, reason) => {
      const server = await serve({
        status,
        type: 'application/json',
        body: `{"error":"SECRET-BODY-${status}"}`,
        headers: {
          'retry-after-ms': '1500',
          'retry-after': '9',
          'x-request-id': 'req-abc',
        },
      });
      close = server.close;
      const { error } = await take(server.url);
      const failure = expectReason(error, reason, status);
      expect(failure.message).toBe(`The model server answered ${status}`);
      expect(failure.retryAfterMs).toBe(1500);
      expect(failure.requestId).toBe('req-abc');
      expect(failure.message).not.toContain('SECRET-BODY');
      expect(JSON.stringify(failure)).not.toContain('SECRET-BODY');
      expect(JSON.stringify(failure)).not.toContain('secret-key');
    },
  );

  it('reads Retry-After as seconds and as an HTTP date', () => {
    expect(retryAfterMsOf({ 'retry-after': '3' })).toBe(3000);
    expect(retryAfterMsOf({ 'retry-after': '30' })).toBe(30000);
    const parsed = retryAfterMsOf({
      'retry-after': new Date(Date.now() + 5000).toUTCString(),
    });
    expect(parsed).toBeGreaterThanOrEqual(3000);
    expect(parsed).toBeLessThanOrEqual(5000);
  });

  it('drops a request id that is not a short token', async () => {
    const server = await serve({
      status: 401,
      type: 'application/json',
      body: '{"error":"no"}',
      headers: { 'x-request-id': 'x'.repeat(201) },
    });
    close = server.close;
    const { error } = await take(server.url);
    const failure = expectReason(error, 'rejected', 401);
    expect(failure.requestId).toBeUndefined();
  });

  it('classifies a 200 body that is not an event stream as interrupted, with no status', async () => {
    const server = await serve({
      status: 200,
      type: 'text/html',
      body: '<html>SECRET-HTML</html>',
    });
    close = server.close;
    const { error } = await take(server.url);
    const failure = expectReason(error, 'interrupted', undefined);
    expect(failure.message).not.toContain('SECRET-HTML');
    expect(JSON.stringify(failure)).not.toContain('SECRET-HTML');
  });

  it('classifies an unreadable JSON chunk as invalid_response', async () => {
    const server = await serve({ body: 'data: {not json\n\ndata: [DONE]\n\n' });
    close = server.close;
    const { error } = await take(server.url);
    const failure = expectReason(error, 'invalid_response', undefined);
    expect(failure.message).not.toContain('{not json');
    expect(JSON.stringify(failure)).not.toContain('{not json');
  });

  it('classifies a disconnect after text as interrupted', async () => {
    const server = await serve({
      body: sse([textDelta('Hi')], false),
      destroyAfterMs: 200,
    });
    close = server.close;
    const { chunks, error } = await take(server.url);
    expect(chunks).toEqual(
      expect.arrayContaining([{ type: 'text', text: 'Hi' }]),
    );
    expectReason(error, 'interrupted', undefined);
  });

  it('classifies a clean close with no finish reason as interrupted', async () => {
    const server = await serve({ body: sse([textDelta('Hi')]) });
    close = server.close;
    const { error } = await take(server.url);
    expectReason(error, 'interrupted', undefined);
  });

  it('classifies finish_reason tool_calls with no tool call as invalid_response', async () => {
    const server = await serve({ body: sse([finish('tool_calls')]) });
    close = server.close;
    const { error } = await take(server.url);
    expectReason(error, 'invalid_response', undefined);
  });

  it('classifies an in-stream error code 429 as rate_limited', async () => {
    const server = await serve({
      body: sse([{ error: { code: '429' } }]),
    });
    close = server.close;
    const { error } = await take(server.url);
    expectReason(error, 'rate_limited', 429);
  });

  it('classifies an in-stream error code 401 as rejected and hides the body', async () => {
    const server = await serve({
      body: sse([{ error: { message: 'nope SECRET-STREAM', code: '401' } }]),
    });
    close = server.close;
    const { error } = await take(server.url);
    const failure = expectReason(error, 'rejected', 401);
    expect(failure.message).not.toContain('SECRET-STREAM');
    expect(JSON.stringify(failure)).not.toContain('SECRET-STREAM');
  });

  it('classifies an in-stream error with no status as server_error', async () => {
    const server = await serve({
      body: sse([{ error: { message: 'boom BODY-SECRET' } }]),
    });
    close = server.close;
    const { error } = await take(server.url);
    const failure = expectReason(error, 'server_error', undefined);
    expect(failure.message).not.toContain('BODY-SECRET');
    expect(JSON.stringify(failure)).not.toContain('BODY-SECRET');
  });

  it.each([
    ['stop', 'stop'],
    ['length', 'length'],
    ['content_filter', 'content_filter'],
  ] as const)(
    'emits one finish chunk for finish_reason %s',
    async (raw, reason) => {
      const server = await serve({
        body: sse([textDelta('Hi'), finish(raw)]),
        headers: { 'x-request-id': 'req-finish' },
      });
      close = server.close;
      const { chunks, error } = await take(server.url);
      expect(error).toBeUndefined();
      expect(chunks.filter(chunk => chunk.type === 'finish')).toEqual([
        {
          type: 'finish',
          reason,
          rawReason: raw,
          requestId: 'req-finish',
        },
      ]);
    },
  );

  it('emits tool_calls when a tool call was received', async () => {
    const server = await serve({
      body: sse([
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_a',
                    type: 'function',
                    function: { name: 'lookup', arguments: '{}' },
                  },
                ],
              },
            },
          ],
        },
        finish('tool_calls'),
      ]),
    });
    close = server.close;
    const withTool = {
      ...input,
      tools: [
        {
          id: 'lookup',
          description: 'Look up',
          inputSchema: { type: 'object' as const },
          schemaHash: 'h',
          readOnly: true,
        },
      ],
    };
    const chunks: ModelChunk[] = [];
    for await (const chunk of clientOf(server.url).stream(withTool, {
      signal,
      sessionId: 'session-1',
    })) {
      chunks.push(chunk);
    }
    expect(chunks.filter(chunk => chunk.type === 'finish')).toEqual([
      { type: 'finish', reason: 'tool_calls', rawReason: 'tool_calls' },
    ]);
    expect(chunks.some(chunk => chunk.type === 'tool_call')).toBe(true);
  });
});
