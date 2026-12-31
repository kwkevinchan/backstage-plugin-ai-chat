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

import { APICallError } from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import type { ModelChunk, ModelInput } from '@kwkevinchan/ai-chat-harness';
import { LlmServer, sseBody, startLlmServer } from '../../__testUtils__';
import { AiSdkModelClient, reasoningProviderOptions } from './AiSdkModelClient';
import {
  anthropicFactory,
  azureFactory,
  googleFactory,
  openaiFactory,
} from './builtInProviders';
import { ModelRequestError, toModelRequestError } from './errors';
import { openaiCompatibleFactory } from './openaiCompatible';

const chunk = (delta: unknown) => ({ choices: [{ index: 0, delta }] });

const input: ModelInput = {
  system: 'sys',
  tools: [
    {
      id: 'catalog:get-entity',
      description: 'Get an entity',
      inputSchema: {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
      },
      schemaHash: 'h',
      readOnly: true,
    },
  ],
  messages: [
    { role: 'user', content: 'hi' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        { callId: 'c1', toolId: 'catalog:get-entity', input: { a: 1 } },
        { callId: 'c2', toolId: 'old:gone', input: {} },
      ],
    },
    { role: 'tool', callId: 'c1', content: '{"ok":true}' },
    { role: 'tool', callId: 'c2', content: 'gone' },
  ],
};

async function collect(stream: AsyncIterable<ModelChunk>) {
  const out: ModelChunk[] = [];
  for await (const part of stream) out.push(part);
  return out;
}

const signal = new AbortController().signal;
const opts = { signal, sessionId: 'session-1' };

function clientOf(
  server: LlmServer,
  extra: { reportUsage?: boolean; parallelToolCalls?: boolean } = {},
) {
  return new AiSdkModelClient(
    openaiCompatibleFactory({
      model: 'test-model',
      baseUrl: server.url,
      apiKey: 'secret-key',
      reportUsage: extra.reportUsage,
      parallelToolCalls: extra.parallelToolCalls,
    }),
    {
      images: false,
      timeoutMs: 2000,
      reportUsage: extra.reportUsage !== false,
      parallelToolCalls: extra.parallelToolCalls,
    },
  );
}

function usageClientOf(
  model: ConstructorParameters<typeof AiSdkModelClient>[0],
) {
  return new AiSdkModelClient(model, {
    images: false,
    timeoutMs: 2000,
    reportUsage: true,
  });
}

/** Every `usage` chunk, the last one included, which is the one that counts. */
function expectUsage(chunks: ModelChunk[], usage: object) {
  const reported = chunks.filter(c => c.type === 'usage');
  expect(reported.length).toBeGreaterThan(0);
  for (const part of reported) {
    expect(part).toStrictEqual({ type: 'usage', ...usage });
  }
}

/** A streamed answer of the OpenAI Responses API. */
const responses = (details: object) => [
  {
    type: 'response.created',
    response: { id: 'r', created_at: 0, model: 'test-model' },
  },
  {
    type: 'response.completed',
    response: {
      usage: {
        input_tokens: 42,
        output_tokens: 7,
        input_tokens_details: details,
      },
    },
  },
];

/** A streamed answer of the Anthropic Messages API. */
const messages = (cache: object) => [
  {
    type: 'message_start',
    message: {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'test-model',
      content: [],
      stop_reason: null,
      usage: { input_tokens: 42, output_tokens: 1, ...cache },
    },
  },
  {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 7 },
  },
  { type: 'message_stop' },
];

/** A streamed answer of the Gemini API, whose events have no type. */
const generate = (cache: object) => [
  {
    type: 'message',
    candidates: [
      {
        content: { role: 'model', parts: [{ text: 'Hi' }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: {
      promptTokenCount: 42,
      candidatesTokenCount: 7,
      ...cache,
    },
  },
];

describe('AiSdkModelClient', () => {
  let server: LlmServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('streams text and sends the request of the Chat Completions API', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({ role: 'assistant', content: '' }),
        chunk({ content: 'Hel' }),
        chunk({ content: 'lo' }),
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    expect(chunks.filter(c => c.type === 'text')).toEqual([
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
    ]);
    expect(server.requests[0].headers.authorization).toBe('Bearer secret-key');
    expect(server.requests[0].body).toMatchObject({
      model: 'test-model',
      stream: true,
      messages: expect.arrayContaining([
        expect.objectContaining({ role: 'user' }),
      ]),
    });
    const tools = server.requests[0].body.tools as Array<{
      function?: { name: string };
    }>;
    expect(tools.map(t => t.function?.name).sort()).toEqual([
      'catalog_get-entity',
    ]);
  });

  it('sends parallel_tool_calls only with tools, when the model declares it (X-09)', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([chunk({ content: 'x' })]),
    }));
    const withTools = clientOf(server, { parallelToolCalls: true });
    await collect(withTools.stream(input, opts));
    await collect(
      withTools.stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        opts,
      ),
    );
    expect(server.requests.map(r => r.body.parallel_tool_calls)).toEqual([
      true,
      undefined,
    ]);
  });

  it('sends no key and no tools when there are none', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([chunk({ content: 'x' })]),
    }));
    const model = openaiCompatibleFactory({
      model: 'test-model',
      baseUrl: server.url,
      reportUsage: true,
    });
    const client = new AiSdkModelClient(model, {
      images: false,
      timeoutMs: 2000,
      reportUsage: true,
    });
    await collect(
      client.stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        opts,
      ),
    );
    expect(server.requests[0].headers.authorization).toBeUndefined();
    expect(server.requests[0].body.tools).toBeUndefined();
  });

  it('puts together a tool call that arrives in pieces', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'call_a',
              type: 'function',
              function: { name: 'catalog_get-entity', arguments: '' },
            },
          ],
        }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '{"na' } }] }),
        chunk({
          tool_calls: [{ index: 0, function: { arguments: 'me":1}' } }],
        }),
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    expect(chunks.filter(c => c.type === 'tool_call')).toEqual([
      {
        type: 'tool_call',
        modelCallId: 'call_a',
        toolId: 'catalog:get-entity',
        input: { name: 1 },
      },
    ]);
  });

  it('maps names the API accepts back to tool ids, and keeps an unknown name', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              function: {
                name: 'catalog_get-entity',
                arguments: '{"name":"x"}',
              },
            },
            {
              index: 1,
              id: 'call_2',
              function: { name: 'unknown_tool', arguments: '{}' },
            },
          ],
        }),
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    const calls = chunks.filter(c => c.type === 'tool_call');
    expect(calls).toEqual([
      {
        type: 'tool_call',
        modelCallId: 'call_1',
        toolId: 'catalog:get-entity',
        input: { name: 'x' },
      },
      {
        type: 'tool_call',
        modelCallId: 'call_2',
        toolId: 'unknown_tool',
        input: {},
      },
    ]);
  });

  it('passes arguments that are not JSON as text, and empty ones as an empty object', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'a',
              function: { name: 'catalog_get-entity', arguments: '{oops' },
            },
            {
              index: 1,
              id: 'b',
              function: { name: 'catalog_get-entity', arguments: '' },
            },
          ],
        }),
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    expect(
      chunks.filter(c => c.type === 'tool_call').map(c => (c as any).input),
    ).toEqual(['{oops', {}]);
  });

  it('gives the reasoning and the text as chunks, in the order they came (D-33)', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({ reasoning_content: 'Look ' }),
        chunk({ reasoning_content: 'first.' }),
        chunk({ content: 'Hi' }),
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    expect(
      chunks.filter(c => c.type === 'reasoning' || c.type === 'text'),
    ).toEqual([
      { type: 'reasoning', text: 'Look ' },
      { type: 'reasoning', text: 'first.' },
      { type: 'text', text: 'Hi' },
    ]);
  });

  it('asks for the usage of a streamed answer and reads it (O-01)', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({ content: 'Hi' }),
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        {
          choices: [],
          usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
        },
      ]),
    }));
    const chunks = await collect(clientOf(server).stream(input, opts));
    expect(chunks.some(c => c.type === 'usage')).toBe(true);
    const usage = chunks.find(c => c.type === 'usage');
    expect(usage).toEqual({
      type: 'usage',
      inputTokens: 42,
      outputTokens: 7,
    });
    expect(server.requests[0].body.stream_options).toEqual({
      include_usage: true,
    });
  });

  it.each([
    ['reports', { cached_tokens: 30 }, { cachedInputTokens: 30 }],
    ['reports as none', { cached_tokens: 0 }, { cachedInputTokens: 0 }],
    ['leaves out', undefined, {}],
  ])(
    'reads the cached tokens the server %s',
    async (_name, details, expected) => {
      server = await startLlmServer(() => ({
        body: sseBody([
          chunk({ content: 'Hi' }),
          { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 42,
              completion_tokens: 7,
              total_tokens: 49,
              ...(details && { prompt_tokens_details: details }),
            },
          },
        ]),
      }));
      const chunks = await collect(clientOf(server).stream(input, opts));
      expectUsage(chunks, {
        inputTokens: 42,
        outputTokens: 7,
        ...expected,
      });
    },
  );

  it.each([
    [
      'openai reporting nothing',
      openaiFactory,
      responses({}),
      { inputTokens: 42 },
    ],
    [
      'openai reporting reads and writes',
      openaiFactory,
      responses({ cached_tokens: 30, cache_write_tokens: 0 }),
      { inputTokens: 42, cachedInputTokens: 30, cacheWriteTokens: 0 },
    ],
    [
      'azure reporting nothing',
      azureFactory,
      responses({}),
      { inputTokens: 42 },
    ],
    [
      'azure reporting no read',
      azureFactory,
      responses({ cached_tokens: 0 }),
      { inputTokens: 42, cachedInputTokens: 0 },
    ],
    [
      'anthropic reporting nothing',
      anthropicFactory,
      messages({}),
      {
        inputTokens: 42,
      },
    ],
    [
      'anthropic reporting reads and writes',
      anthropicFactory,
      messages({
        cache_read_input_tokens: 30,
        cache_creation_input_tokens: 0,
      }),
      { inputTokens: 72, cachedInputTokens: 30, cacheWriteTokens: 0 },
    ],
    [
      'google reporting nothing',
      googleFactory,
      generate({}),
      { inputTokens: 42 },
    ],
    [
      'google reporting reads',
      googleFactory,
      generate({ cachedContentTokenCount: 30 }),
      { inputTokens: 42, cachedInputTokens: 30 },
    ],
  ])(
    'reads the cache tokens of %s',
    async (_name, factory, events, expected) => {
      const model = factory({
        model: 'test-model',
        baseUrl: 'https://llm.example.com/v1',
        apiKey: 'secret-key',
        fetch: async () =>
          new Response(
            events
              .map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
              .join(''),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
      });
      const chunks = await collect(usageClientOf(model).stream(input, opts));
      expectUsage(chunks, { outputTokens: 7, ...expected });
    },
  );

  it.each([
    [
      'a positive count beside DeepSeek fields',
      800,
      { prompt_tokens: 900, prompt_cache_hit_tokens: 800 },
      { cachedInputTokens: 800 },
    ],
    [
      'a 0 DeepSeek reported',
      0,
      { prompt_tokens: 900, prompt_cache_hit_tokens: 0 },
      { cachedInputTokens: 0 },
    ],
    [
      'no false 0 for DeepSeek hits the SDK did not read',
      0,
      { prompt_tokens: 900, prompt_cache_hit_tokens: 800 },
      {},
    ],
    [
      'a 0 of a provider without raw usage',
      0,
      undefined,
      { cachedInputTokens: 0 },
    ],
  ])('keeps %s', async (_name, cacheRead, raw, expected) => {
    const model = new MockLanguageModelV4({
      doStream: (async () => ({
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: {
                total: 900,
                noCache: undefined,
                cacheRead,
                cacheWrite: undefined,
              },
              outputTokens: {
                total: 7,
                text: undefined,
                reasoning: undefined,
              },
              raw,
            },
          },
        ]),
      })) as MockLanguageModelV4['doStream'],
    });
    const chunks = await collect(usageClientOf(model).stream(input, opts));
    expectUsage(chunks, {
      inputTokens: 900,
      outputTokens: 7,
      ...expected,
    });
  });

  it('sends no stream_options when reportUsage is false', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([chunk({ content: 'Hi' })]),
    }));
    await collect(clientOf(server, { reportUsage: false }).stream(input, opts));
    expect(server.requests[0].body).not.toHaveProperty('stream_options');
  });

  it('reports a refusal without the key or the error body (O-01)', async () => {
    server = await startLlmServer(() => ({
      status: 401,
      type: 'application/json',
      body: '{"error":"bad key"}',
    }));
    const error = await collect(clientOf(server).stream(input, opts)).catch(
      e => e,
    );
    expect(error).toBeInstanceOf(ModelRequestError);
    expect(error.status).toBe(401);
    expect(error.message).toBe('The model server answered 401');
    expect(error.message).not.toContain('bad key');
    expect(error.message).not.toContain('secret-key');
    expect(JSON.stringify(error)).not.toContain('bad key');
  });

  it('stops when the caller aborts', async () => {
    server = await startLlmServer(() => ({ body: sseBody([]) }));
    const controller = new AbortController();
    controller.abort();
    await expect(
      collect(
        clientOf(server).stream(input, {
          signal: controller.signal,
          sessionId: 'session-1',
        }),
      ),
    ).rejects.toThrow('cancelled');
  });

  it('sends same-turn reasoning and opaque providerMetadata back as reasoning parts', async () => {
    const seen: unknown[] = [];
    const model = new MockLanguageModelV4({
      doStream: (async options => {
        seen.push(options.prompt);
        return {
          stream: convertArrayToReadableStream([
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 't' },
            { type: 'text-delta', id: 't', delta: 'ok' },
            { type: 'text-end', id: 't' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: undefined,
                  cacheRead: undefined,
                  cacheWrite: undefined,
                },
                outputTokens: {
                  total: 1,
                  text: undefined,
                  reasoning: undefined,
                },
              },
            },
          ]),
        };
      }) as MockLanguageModelV4['doStream'],
    });
    const client = new AiSdkModelClient(model, {
      images: false,
      timeoutMs: 2000,
      reportUsage: true,
    });
    await collect(
      client.stream(
        {
          system: 'sys',
          tools: [],
          messages: [
            { role: 'user', content: 'hi' },
            {
              role: 'assistant',
              content: '',
              toolCalls: [{ callId: 'c1', toolId: 't', input: {} }],
              reasoning: {
                text: 'think',
                providerMetadata: { anthropic: { signature: 'sig' } },
              },
            },
            { role: 'tool', callId: 'c1', content: 'ok' },
          ],
        },
        opts,
      ),
    );
    expect(JSON.stringify(seen)).toContain('think');
    expect(JSON.stringify(seen)).toContain('sig');
    // The tool result names the tool of its call, for providers that match
    // a result by the function name.
    const prompt = seen[0] as Array<{ role: string; content: unknown }>;
    const toolMessage = prompt.find(m => m.role === 'tool');
    expect(toolMessage?.content).toEqual([
      expect.objectContaining({
        type: 'tool-result',
        toolCallId: 'c1',
        toolName: 't',
      }),
    ]);
  });

  it('captures providerMetadata from reasoning-delta chunks', async () => {
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          { type: 'reasoning-start', id: 'r' },
          {
            type: 'reasoning-delta',
            id: 'r',
            delta: 'think',
            providerMetadata: { anthropic: { signature: 'sig' } },
          },
          { type: 'reasoning-end', id: 'r' },
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Hi' },
          { type: 'text-end', id: 't' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: {
                total: 1,
                noCache: undefined,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: {
                total: 1,
                text: undefined,
                reasoning: undefined,
              },
            },
          },
        ]),
      } as unknown as MockLanguageModelV4['doStream'],
    });
    const chunks = await collect(
      new AiSdkModelClient(model, {
        images: false,
        timeoutMs: 2000,
        reportUsage: false,
      }).stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        opts,
      ),
    );
    expect(chunks.filter(c => c.type === 'reasoning')).toEqual([
      {
        type: 'reasoning',
        text: 'think',
        providerMetadata: { anthropic: { signature: 'sig' } },
      },
    ]);
  });

  it('keeps the metadata of a tool call only from a provider that gives a thought signature', async () => {
    const callWith = (toolCallId: string, providerMetadata: object) => ({
      type: 'tool-call',
      toolCallId,
      toolName: 't',
      input: '{}',
      providerMetadata,
    });
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          callWith('m1', {
            google: { thoughtSignature: 'sig' },
            openai: { itemId: 'item-1' },
          }),
          callWith('m2', { openai: { itemId: 'item-2' } }),
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: {
                total: 1,
                noCache: undefined,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: {
                total: 1,
                text: undefined,
                reasoning: undefined,
              },
            },
          },
        ]),
      } as unknown as MockLanguageModelV4['doStream'],
    });
    const chunks = await collect(
      new AiSdkModelClient(model, {
        images: false,
        timeoutMs: 2000,
        reportUsage: false,
      }).stream(
        {
          system: 's',
          messages: [{ role: 'user', content: 'x' }],
          tools: [
            {
              id: 't',
              description: 't',
              inputSchema: { type: 'object' },
              schemaHash: 'h',
              readOnly: true,
            },
          ],
        },
        opts,
      ),
    );
    const call = { type: 'tool_call', toolId: 't', input: {} };
    expect(chunks.filter(c => c.type === 'tool_call')).toEqual([
      {
        ...call,
        modelCallId: 'm1',
        providerMetadata: { google: { thoughtSignature: 'sig' } },
      },
      { ...call, modelCallId: 'm2' },
    ]);
  });

  it('captures providerMetadata from reasoning-start and reasoning-end chunks', async () => {
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          {
            type: 'reasoning-start',
            id: 'r',
            providerMetadata: { openai: { itemId: 'rs_1' } },
          },
          { type: 'reasoning-delta', id: 'r', delta: 'think' },
          {
            type: 'reasoning-end',
            id: 'r',
            providerMetadata: { openai: { reasoningEncryptedContent: 'enc' } },
          },
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Hi' },
          { type: 'text-end', id: 't' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: {
                total: 1,
                noCache: undefined,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: {
                total: 1,
                text: undefined,
                reasoning: undefined,
              },
            },
          },
        ]),
      } as unknown as MockLanguageModelV4['doStream'],
    });
    const chunks = await collect(
      new AiSdkModelClient(model, {
        images: false,
        timeoutMs: 2000,
        reportUsage: false,
      }).stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        opts,
      ),
    );
    expect(chunks.filter(c => c.type === 'reasoning')).toEqual([
      {
        type: 'reasoning',
        text: '',
        providerMetadata: { openai: { itemId: 'rs_1' } },
      },
      { type: 'reasoning', text: 'think' },
      {
        type: 'reasoning',
        text: '',
        providerMetadata: { openai: { reasoningEncryptedContent: 'enc' } },
      },
    ]);
  });

  it('maps reasoningEffort to providerOptions for openai, anthropic, google, azure, and openai-compatible, and omits it when unset', async () => {
    expect(reasoningProviderOptions('openai', undefined)).toBeUndefined();
    expect(reasoningProviderOptions('openai', 'high')).toEqual({
      openai: { reasoningEffort: 'high' },
    });
    expect(reasoningProviderOptions('azure', 'medium')).toEqual({
      azure: { reasoningEffort: 'medium' },
      openai: { reasoningEffort: 'medium' },
    });
    expect(reasoningProviderOptions('anthropic', 'low')).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 2048 } },
    });
    expect(reasoningProviderOptions('anthropic', 'medium')).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 8192 } },
    });
    expect(reasoningProviderOptions('anthropic', 'high')).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 16384 } },
    });
    expect(reasoningProviderOptions('google', 'high')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'high' } },
    });
    expect(reasoningProviderOptions('openai-compatible', 'low')).toEqual({
      openaiCompatible: { reasoningEffort: 'low' },
    });

    let capturedOptions: Record<string, unknown> | undefined;
    const mockModel = new MockLanguageModelV4({
      doStream: (async (callOptions: {
        providerOptions?: Record<string, unknown>;
      }) => {
        capturedOptions = callOptions.providerOptions;
        return {
          stream: convertArrayToReadableStream([
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'ok' },
            { type: 'text-end', id: 't1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: undefined,
                  cacheRead: undefined,
                  cacheWrite: undefined,
                },
                outputTokens: {
                  total: 1,
                  text: undefined,
                  reasoning: undefined,
                },
              },
            },
          ]),
        };
      }) as unknown as MockLanguageModelV4['doStream'],
    });

    const anthropicClient = new AiSdkModelClient(mockModel, {
      provider: 'anthropic',
      images: false,
      reasoning: true,
      timeoutMs: 2000,
      reportUsage: false,
    });
    expect(anthropicClient.capabilities.reasoning).toBe(true);

    await collect(
      anthropicClient.stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        { ...opts, reasoningEffort: 'high' },
      ),
    );
    expect(capturedOptions).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 16384 } },
    });

    capturedOptions = undefined;
    await collect(
      anthropicClient.stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        opts,
      ),
    );
    expect(capturedOptions).toBeUndefined();

    server = await startLlmServer(() => ({
      body: sseBody([
        chunk({ role: 'assistant', content: 'ok' }),
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]),
    }));
    await collect(
      clientOf(server).stream(
        { system: 's', messages: [{ role: 'user', content: 'x' }], tools: [] },
        { ...opts, reasoningEffort: 'medium' },
      ),
    );
    expect(server.requests[0].body).toMatchObject({
      reasoning_effort: 'medium',
    });
  });

  it('uses input.allToolIds to keep colliding tool names stable and map direct calls to unrevealed directory tools', async () => {
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: 'stream-start', warnings: [] },
          {
            type: 'tool-call',
            toolCallId: 'm1',
            toolName: 'a_b',
            input: '{}',
          },
          {
            type: 'tool-call',
            toolCallId: 'm2',
            toolName: 'a_b_2',
            input: '{}',
          },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: {
                total: 1,
                noCache: undefined,
                cacheRead: undefined,
                cacheWrite: undefined,
              },
              outputTokens: {
                total: 1,
                text: undefined,
                reasoning: undefined,
              },
            },
          },
        ]),
      } as unknown as MockLanguageModelV4['doStream'],
    });

    // Only `a:b` is currently in `tools`; `a.b` is still in the directory (`allToolIds`).
    // Because `'a.b' < 'a:b'`, `a.b` keeps `a_b` and `a:b` keeps `a_b_2` without renumbering.
    const chunks = await collect(
      new AiSdkModelClient(model, {
        images: false,
        timeoutMs: 2000,
        reportUsage: false,
      }).stream(
        {
          system: 's',
          messages: [{ role: 'user', content: 'x' }],
          tools: [
            {
              id: 'a:b',
              description: 'colon tool',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: true,
            },
          ],
          allToolIds: ['a.b', 'a:b'],
        },
        opts,
      ),
    );

    expect(chunks.filter(c => c.type === 'tool_call')).toEqual([
      { type: 'tool_call', modelCallId: 'm1', toolId: 'a.b', input: {} },
      { type: 'tool_call', modelCallId: 'm2', toolId: 'a:b', input: {} },
    ]);
  });
});

describe('ModelRequestError (O-01)', () => {
  it('does not put an APICallError body in the message', () => {
    const error = toModelRequestError(
      new APICallError({
        message: 'Unauthorized: conversation leaked',
        url: 'https://llm.example/v1/chat/completions?api_key=secret',
        requestBodyValues: { messages: [{ role: 'user', content: 'hi' }] },
        statusCode: 401,
        responseBody: '{"error":"bad key"}',
      }),
      AbortSignal.timeout(1000),
    );
    expect(error).toBeInstanceOf(ModelRequestError);
    expect(error.status).toBe(401);
    expect(error.message).toBe('The model server answered 401');
    expect(error.message).not.toContain('bad key');
    expect(error.message).not.toContain('secret');
    expect(error.message).not.toContain('conversation leaked');
    expect(JSON.stringify(error)).not.toContain('bad key');
  });
});
