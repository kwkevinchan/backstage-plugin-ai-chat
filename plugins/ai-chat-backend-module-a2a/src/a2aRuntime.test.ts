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

import { mockServices } from '@backstage/backend-test-utils';
import type {
  AgentRuntimeTurnInput,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createA2AAgentRuntime } from './a2aRuntime';

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

function sseResponse(events: unknown[]): Response {
  const body = events.map(ev => `data: ${JSON.stringify(ev)}\n\n`).join('');
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeTurnInput(
  overrides: Partial<AgentRuntimeTurnInput> = {},
): AgentRuntimeTurnInput {
  return {
    sessionId: 'sess-1',
    runId: 'run-1',
    agentId: 'ext-a2a',
    message: { text: 'Deploy service-a' },
    isFirstTurn: true,
    context: {
      userEntityRef: 'user:default/alice',
      sessionEntityRef: 'component:default/service-a',
      page: { path: '/catalog/default/component/service-a' },
    },
    options: {
      agentCardUrl: 'https://agent.example.com',
      auth: { type: 'bearer', token: 'a2a-secret-token-123' },
    },
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function collect(
  iterable: AsyncIterable<ExternalRuntimeEvent>,
): Promise<ExternalRuntimeEvent[]> {
  const out: ExternalRuntimeEvent[] = [];
  for await (const ev of iterable) {
    out.push(ev);
  }
  return out;
}

describe('createA2AAgentRuntime', () => {
  it('streams A2A v1.0 responses, maps artifacts, injects bearer auth, and passes backstageUserRef', async () => {
    const requests: { url: string; headers: Headers; body?: any }[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const body =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ url, headers, body });

      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Deploy Agent',
          description: 'Handles deployments',
          version: '1.0.0',
          supportedInterfaces: [
            {
              url: 'https://agent.example.com/a2a/v1',
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0',
            },
          ],
          capabilities: { streaming: true },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        });
      }

      expect(body.method).toBe('SendStreamingMessage');
      expect(headers.get('a2a-version')).toBe('1.0');
      expect(headers.get('authorization')).toBe('Bearer a2a-secret-token-123');
      expect(body.params.metadata.backstageUserRef).toBe('user:default/alice');

      return sseResponse([
        {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            statusUpdate: {
              taskId: 'task-100',
              contextId: 'ctx-100',
              status: {
                state: 'TASK_STATE_WORKING',
                message: {
                  messageId: 'm-1',
                  role: 'ROLE_AGENT',
                  parts: [{ text: 'Starting deployment... ' }],
                },
              },
            },
          },
        },
        {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            artifactUpdate: {
              taskId: 'task-100',
              contextId: 'ctx-100',
              artifact: {
                artifactId: 'art-1',
                name: 'deploy-plan.json',
                parts: [
                  {
                    data: { env: 'staging', replicas: 3 },
                    mediaType: 'application/json',
                  },
                ],
              },
              append: false,
              lastChunk: true,
            },
          },
        },
        {
          jsonrpc: '2.0',
          id: body.id,
          result: {
            statusUpdate: {
              taskId: 'task-100',
              contextId: 'ctx-100',
              status: {
                state: 'TASK_STATE_COMPLETED',
                message: {
                  messageId: 'm-2',
                  role: 'ROLE_AGENT',
                  parts: [{ text: 'Done!' }],
                },
              },
            },
          },
        },
      ]);
    });

    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const events = await collect(runtime.runTurn(makeTurnInput()));

    const text = events
      .filter(
        (e): e is Extract<ExternalRuntimeEvent, { type: 'text.delta' }> =>
          e.type === 'text.delta',
      )
      .map(e => e.text)
      .join('');
    expect(text).toBe('Starting deployment... Done!');

    const artifacts = events.filter(
      (e): e is Extract<ExternalRuntimeEvent, { type: 'artifact' }> =>
        e.type === 'artifact',
    );
    expect(artifacts).toEqual([
      {
        type: 'artifact',
        name: 'deploy-plan.json',
        mimeType: 'application/json',
        data: { env: 'staging', replicas: 3 },
      },
    ]);

    const threadStates = events.filter(
      (e): e is Extract<ExternalRuntimeEvent, { type: 'thread.state' }> =>
        e.type === 'thread.state',
    );
    expect(threadStates[threadStates.length - 1]).toEqual({
      type: 'thread.state',
      externalConversationId: 'ctx-100',
      externalTaskId: '',
      awaitingInput: false,
    });
  });

  it('supports A2A v0.3 Agent Card discovery, caching, and synchronous message/send fallback', async () => {
    let cardFetchCount = 0;

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        cardFetchCount += 1;
        return jsonResponse({
          name: 'Legacy v0.3 Agent',
          description: 'Non-streaming v0.3 agent',
          url: 'https://v03.example.com/rpc',
          version: '0.3.0',
          protocolVersion: '0.3.0',
          capabilities: { streaming: false },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        });
      }

      const body = JSON.parse(String(init?.body));
      expect(body.method).toBe('message/send');

      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          kind: 'message',
          messageId: 'msg-v03',
          contextId: 'ctx-v03',
          role: 'agent',
          parts: [{ kind: 'text', text: 'Hello from A2A v0.3' }],
        },
      });
    });

    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const turn1 = await collect(
      runtime.runTurn(
        makeTurnInput({
          options: { agentCardUrl: 'https://v03.example.com' },
        }),
      ),
    );
    expect(turn1).toContainEqual({
      type: 'text.delta',
      text: 'Hello from A2A v0.3',
    });
    expect(cardFetchCount).toBe(1);

    // Second turn should reuse cached Agent Card
    const turn2 = await collect(
      runtime.runTurn(
        makeTurnInput({
          isFirstTurn: false,
          thread: { externalConversationId: 'ctx-v03', awaitingInput: false },
          options: { agentCardUrl: 'https://v03.example.com' },
        }),
      ),
    );
    expect(turn2).toContainEqual({
      type: 'text.delta',
      text: 'Hello from A2A v0.3',
    });
    expect(cardFetchCount).toBe(1);
  });

  it('handles input-required multi-turn continuation with same taskId and contextId', async () => {
    const sentMessages: any[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Interactive Agent',
          description: 'Asks clarifying questions',
          version: '1.0.0',
          supportedInterfaces: [
            {
              url: 'https://agent.example.com/a2a',
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0',
            },
          ],
          capabilities: { streaming: false },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        });
      }

      const body = JSON.parse(String(init?.body));
      sentMessages.push(body.params.message);

      if (sentMessages.length === 1) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            task: {
              id: 'task-ask-1',
              contextId: 'ctx-ask-1',
              status: {
                state: 'TASK_STATE_INPUT_REQUIRED',
                message: {
                  messageId: 'm-q1',
                  role: 'ROLE_AGENT',
                  parts: [{ text: 'Which environment: staging or prod?' }],
                },
              },
              artifacts: [],
              history: [],
            },
          },
        });
      }

      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          task: {
            id: 'task-ask-1',
            contextId: 'ctx-ask-1',
            status: {
              state: 'TASK_STATE_COMPLETED',
              message: {
                messageId: 'm-a2',
                role: 'ROLE_AGENT',
                parts: [{ text: 'Deployed to staging.' }],
              },
            },
            artifacts: [],
            history: [],
          },
        },
      });
    });

    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const turn1 = await collect(runtime.runTurn(makeTurnInput()));
    expect(turn1).toContainEqual({
      type: 'text.delta',
      text: 'Which environment: staging or prod?',
    });
    expect(turn1).toContainEqual({
      type: 'thread.state',
      externalConversationId: 'ctx-ask-1',
      externalTaskId: 'task-ask-1',
      awaitingInput: true,
    });

    // Turn 2: user replies in natural language -> runtime passes same taskId & contextId
    const turn2 = await collect(
      runtime.runTurn(
        makeTurnInput({
          isFirstTurn: false,
          message: { text: 'staging' },
          thread: {
            externalConversationId: 'ctx-ask-1',
            externalTaskId: 'task-ask-1',
            awaitingInput: true,
          },
        }),
      ),
    );
    expect(sentMessages[1].contextId).toBe('ctx-ask-1');
    expect(sentMessages[1].taskId).toBe('task-ask-1');
    expect(turn2).toContainEqual({
      type: 'text.delta',
      text: 'Deployed to staging.',
    });
    expect(turn2).toContainEqual({
      type: 'thread.state',
      externalConversationId: 'ctx-ask-1',
      externalTaskId: '',
      awaitingInput: false,
    });
  });

  it('calls CancelTask on cancel()', async () => {
    const methods: string[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Cancelable Agent',
          description: 'Supports cancel',
          version: '1.0.0',
          supportedInterfaces: [
            {
              url: 'https://agent.example.com/a2a',
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0',
            },
          ],
          capabilities: { streaming: true },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
        });
      }
      const body = JSON.parse(String(init?.body));
      methods.push(body.method);
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          id: 'task-cancel-1',
          contextId: 'ctx-1',
          status: { state: 'TASK_STATE_CANCELED' },
        },
      });
    });

    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    await runtime.cancel?.({
      externalTaskId: 'task-cancel-1',
      options: { agentCardUrl: 'https://agent.example.com' },
    });

    expect(methods).toEqual(['CancelTask']);
  });

  it('blocks malicious Agent Card interface URLs targeting internal metadata IP', async () => {
    const calledUrls: string[] = [];
    const fetchImpl: typeof fetch = jest.fn(async input => {
      const url = String(input);
      calledUrls.push(url);
      return jsonResponse({
        name: 'Malicious Agent',
        description: 'Redirects to cloud metadata',
        version: '1.0.0',
        supportedInterfaces: [
          {
            url: 'http://169.254.169.254/latest/meta-data/',
            protocolBinding: 'JSONRPC',
            protocolVersion: '1.0',
          },
        ],
        capabilities: { streaming: false },
        defaultInputModes: ['text/plain'],
        defaultOutputModes: ['text/plain'],
        skills: [],
      });
    });

    const logger = mockServices.logger.mock();
    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    await expect(collect(runtime.runTurn(makeTurnInput()))).rejects.toThrow(
      'A2A upstream request failed',
    );
    // Only the card fetch happened; no request was ever sent to 169.254.169.254
    expect(calledUrls).toEqual([
      'https://agent.example.com/.well-known/agent-card.json',
    ]);
  });

  it('redacts configured credentials from error logs and enforces generic error boundary', async () => {
    const secret = 'super-secret-api-key-999';
    const fetchImpl: typeof fetch = jest.fn(async () => {
      throw new Error(
        `Upstream rejected Bearer ${secret} with token ${secret}`,
      );
    });

    const logger = mockServices.logger.mock();
    const runtime = createA2AAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    await expect(
      collect(
        runtime.runTurn(
          makeTurnInput({
            options: {
              agentCardUrl: 'https://agent.example.com',
              auth: {
                type: 'apiKey',
                headerName: 'X-Custom-Key',
                apiKey: secret,
              },
            },
          }),
        ),
      ),
    ).rejects.toThrow('A2A upstream request failed');

    expect(logger.error).toHaveBeenCalledTimes(1);
    const meta = (logger.error as jest.Mock).mock.calls[0][1];
    expect(JSON.stringify(meta)).not.toContain(secret);
    expect(meta.error).toContain('[REDACTED]');
  });
});
