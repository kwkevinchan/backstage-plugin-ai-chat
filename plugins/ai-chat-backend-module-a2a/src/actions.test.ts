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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { parseA2ARuntimeOptions } from './config';
import { readA2ATargetsFromConfig, registerA2AActions } from './actions';

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createFakeRegistry() {
  const registered = new Map<string, any>();
  const registry = {
    register: jest.fn((def: any) => {
      registered.set(def.name, def);
    }),
  } as unknown as ActionsRegistryService;
  return { registry, registered };
}

describe('registerA2AActions', () => {
  const targets = {
    'deploy-bot': {
      ...parseA2ARuntimeOptions({
        agentCardUrl: 'https://agent.example.com',
        auth: { type: 'bearer', token: 'a2a-action-secret-123' },
      }),
      detailUrlTemplate: 'https://agent.example.com/tasks/{taskId}',
    },
  };

  it('dispatches via a2a:send-message (returnImmediately) and polls via a2a:get-task', async () => {
    const rpcCalls: any[] = [];
    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Deploy Bot',
          description: 'Runs deployments',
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

      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body));
      rpcCalls.push({ auth: headers.get('authorization'), body });

      if (body.method === 'SendMessage') {
        return jsonResponse({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            task: {
              id: 'task-42',
              contextId: 'ctx-42',
              status: {
                state: 'TASK_STATE_WORKING',
                message: {
                  messageId: 'm-1',
                  role: 'ROLE_AGENT',
                  parts: [{ text: 'Deployment started' }],
                },
              },
              artifacts: [],
              history: [],
            },
          },
        });
      }

      if (body.method === 'GetTask') {
        return jsonResponse({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            id: 'task-42',
            contextId: 'ctx-42',
            status: {
              state: 'TASK_STATE_COMPLETED',
              message: {
                messageId: 'm-2',
                role: 'ROLE_AGENT',
                parts: [{ text: 'Deployed v2.1 to staging' }],
              },
            },
            artifacts: [
              {
                artifactId: 'art-1',
                name: 'report.txt',
                parts: [{ text: 'All pods healthy', mediaType: 'text/plain' }],
              },
            ],
            history: [],
          },
        });
      }

      throw new Error(`Unexpected method: ${body.method}`);
    });

    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const sendAction = registered.get('a2a:send-message');
    const getAction = registered.get('a2a:get-task');
    expect(sendAction.attributes.readOnly).toBe(false);
    expect(getAction.attributes.readOnly).toBe(true);

    const dispatched = await sendAction.action({
      input: {
        target: 'deploy-bot',
        message: 'Deploy v2.1 to staging',
        aiChat: { requestedBy: 'user:default/alice' },
      },
      credentials: mockCredentials.user('user:default/alice'),
    });
    expect(rpcCalls[0].auth).toBe('Bearer a2a-action-secret-123');
    expect(rpcCalls[0].body.params.configuration.returnImmediately).toBe(true);
    expect(rpcCalls[0].body.params.metadata.backstageUserRef).toBe(
      'user:default/alice',
    );
    expect(dispatched.output).toEqual({
      target: 'deploy-bot',
      taskId: 'task-42',
      contextId: 'ctx-42',
      status: 'working',
      summary: 'Deployment started',
      detailUrl: 'https://agent.example.com/tasks/task-42',
    });

    const polled = await getAction.action({
      input: { target: 'deploy-bot', taskId: 'task-42' },
    });
    expect(rpcCalls[1].auth).toBe('Bearer a2a-action-secret-123');
    expect(rpcCalls[1].body.params.id).toBe('task-42');
    expect(polled.output).toEqual({
      target: 'deploy-bot',
      taskId: 'task-42',
      contextId: 'ctx-42',
      status: 'completed',
      summary: 'Deployed v2.1 to staging',
      detailUrl: 'https://agent.example.com/tasks/task-42',
      artifacts: [
        {
          name: 'report.txt',
          mimeType: 'text/plain',
          text: 'All pods healthy',
        },
      ],
    });
  });

  it('refuses an input that names another user or a reserved metadata key', async () => {
    const fetchImpl = jest.fn();
    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });
    const send = (input: Record<string, unknown>) =>
      registered.get('a2a:send-message').action({
        input: { target: 'deploy-bot', message: 'hi', ...input },
        credentials: mockCredentials.user('user:default/mallory'),
      });

    await expect(
      send({ aiChat: { requestedBy: 'user:default/admin' } }),
    ).rejects.toThrow('aiChat.requestedBy must be the calling user');
    await expect(
      send({ metadata: { backstageUserRef: 'user:default/admin' } }),
    ).rejects.toThrow('reserved');
    await expect(send({ metadata: { aiChat: {} } })).rejects.toThrow(
      'reserved',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects unlisted target ids to prevent arbitrary URL SSRF', async () => {
    const fetchImpl = jest.fn();
    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    await expect(
      registered.get('a2a:send-message').action({
        input: {
          target: 'http://169.254.169.254/latest/meta-data/',
          message: 'steal metadata',
        },
      }),
    ).rejects.toThrow(/Unknown A2A target/i);

    await expect(
      registered.get('a2a:get-task').action({
        input: { target: 'unknown-target', taskId: 't-1' },
      }),
    ).rejects.toThrow(/Unknown A2A target/i);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('redacts secrets and enforces generic O-01 error boundary on upstream failure', async () => {
    const fetchImpl: typeof fetch = jest.fn(async () => {
      throw new Error('Upstream rejected Bearer a2a-action-secret-123');
    });
    const logger = mockServices.logger.mock();
    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    await expect(
      registered.get('a2a:get-task').action({
        input: { target: 'deploy-bot', taskId: 't-1' },
      }),
    ).rejects.toThrow('A2A upstream request failed');

    expect(logger.error).toHaveBeenCalledTimes(1);
    const meta = (logger.error as jest.Mock).mock.calls[0][1];
    expect(JSON.stringify(meta)).not.toContain('a2a-action-secret-123');
    expect(meta.error).toContain('[REDACTED]');
  });

  it('cancels a task via a2a:cancel-task and rejects unknown targets', async () => {
    const rpcMethods: string[] = [];
    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Deploy Bot',
          description: 'Runs deployments',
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
      const body = JSON.parse(String(init?.body));
      rpcMethods.push(body.method);
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          id: body.params.id,
          contextId: 'ctx-cancel-1',
          status: {
            state: 'TASK_STATE_CANCELED',
            message: {
              messageId: 'm-c',
              role: 'ROLE_AGENT',
              parts: [{ text: 'Deployment canceled.' }],
            },
          },
        },
      });
    });

    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const res = await registered.get('a2a:cancel-task').action({
      input: { target: 'deploy-bot', taskId: 't-cancel-9' },
    });
    expect(rpcMethods).toEqual(['CancelTask']);
    expect(res.output).toEqual({
      target: 'deploy-bot',
      taskId: 't-cancel-9',
      contextId: 'ctx-cancel-1',
      status: 'canceled',
      summary: 'Deployment canceled.',
      detailUrl: 'https://agent.example.com/tasks/t-cancel-9',
    });

    await expect(
      registered.get('a2a:cancel-task').action({
        input: { target: 'unknown-target', taskId: 't-cancel-9' },
      }),
    ).rejects.toThrow(/Unknown A2A target/i);
  });

  it('aborts stalled A2A action calls when target timeoutSeconds expires', async () => {
    const fetchImpl: typeof fetch = jest.fn(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/.well-known/agent-card.json')) {
        return jsonResponse({
          name: 'Slow Bot',
          description: 'Slow upstream',
          version: '1.0.0',
          supportedInterfaces: [
            {
              url: 'https://agent.example.com/a2a/v1',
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
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const fastTimeoutTargets = {
      'slow-bot': {
        ...parseA2ARuntimeOptions({
          agentCardUrl: 'https://agent.example.com',
          timeoutSeconds: 0.05,
        }),
      },
    };
    const { registry, registered } = createFakeRegistry();
    registerA2AActions({
      actionsRegistry: registry,
      targets: fastTimeoutTargets,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    await expect(
      registered.get('a2a:get-task').action({
        input: { target: 'slow-bot', taskId: 't-slow' },
      }),
    ).rejects.toThrow('A2A upstream request failed');
  });
});

describe('readA2ATargetsFromConfig', () => {
  it('names aiChat.a2a.targets.<id> in validation errors instead of A2A runtimeOptions', () => {
    const badUrl = mockServices.rootConfig({
      data: { aiChat: { a2a: { targets: { bot: { agentCardUrl: 123 } } } } },
    });
    expect(() => readA2ATargetsFromConfig(badUrl)).toThrow(
      'aiChat.a2a.targets.bot.agentCardUrl must be a string',
    );

    const badStreaming = mockServices.rootConfig({
      data: {
        aiChat: {
          a2a: {
            targets: {
              bot: {
                agentCardUrl: 'https://agent.example.com',
                streaming: 'yes',
              },
            },
          },
        },
      },
    });
    expect(() => readA2ATargetsFromConfig(badStreaming)).toThrow(
      'aiChat.a2a.targets.bot.streaming must be a boolean',
    );

    const badAuth = mockServices.rootConfig({
      data: {
        aiChat: {
          a2a: {
            targets: {
              bot: {
                agentCardUrl: 'https://agent.example.com',
                auth: { type: 'bearer' },
              },
            },
          },
        },
      },
    });
    expect(() => readA2ATargetsFromConfig(badAuth)).toThrow(
      'aiChat.a2a.targets.bot.auth.token is required when auth.type is "bearer"',
    );
  });
});
