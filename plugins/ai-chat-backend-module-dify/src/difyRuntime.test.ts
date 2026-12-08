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
import { createDifyAgentRuntime } from './difyRuntime';

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

function sseResponse(events: unknown[]): Response {
  const body = events.map(ev => `data: ${JSON.stringify(ev)}\n\n`).join('');
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function makeTurnInput(
  overrides: Partial<AgentRuntimeTurnInput> = {},
): AgentRuntimeTurnInput {
  return {
    sessionId: 'sess-dify-1',
    runId: 'run-dify-1',
    agentId: 'dify-helper',
    message: { text: 'Summarize the service docs' },
    isFirstTurn: true,
    context: {
      userEntityRef: 'user:default/alice',
      sessionEntityRef: 'component:default/payments',
      entitySummary: 'Payments API owned by team-checkout',
    },
    options: {
      baseUrl: 'https://api.dify.ai',
      apiKey: 'app-dify-secret-123',
      responseMode: 'streaming',
      entityContextInputKey: 'backstage_context',
      defaultInputs: { locale: 'en' },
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

describe('createDifyAgentRuntime', () => {
  it('injects entity context inputs on first turn only and continues with conversation_id on follow-up turns', async () => {
    const payloads: any[] = [];
    const authHeaders: (string | null)[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (_url, init) => {
      authHeaders.push(new Headers(init?.headers).get('authorization'));
      payloads.push(JSON.parse(String(init?.body)));

      if (payloads.length === 1) {
        return sseResponse([
          {
            event: 'agent_thought',
            conversation_id: 'dify-conv-1',
            task_id: 'dify-task-1',
            thought: 'Checking payments overview...',
          },
          {
            event: 'message',
            conversation_id: 'dify-conv-1',
            task_id: 'dify-task-1',
            answer: 'Payments API ',
          },
          {
            event: 'message',
            conversation_id: 'dify-conv-1',
            task_id: 'dify-task-1',
            answer: 'is owned by team-checkout.',
          },
          {
            event: 'message_end',
            conversation_id: 'dify-conv-1',
            task_id: 'dify-task-1',
          },
        ]);
      }

      return sseResponse([
        {
          event: 'message',
          conversation_id: 'dify-conv-1',
          task_id: 'dify-task-2',
          answer: 'Follow-up answer.',
        },
        {
          event: 'message_end',
          conversation_id: 'dify-conv-1',
          task_id: 'dify-task-2',
        },
      ]);
    });

    const runtime = createDifyAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const turn1 = await collect(runtime.runTurn(makeTurnInput()));
    expect(authHeaders[0]).toBe('Bearer app-dify-secret-123');
    expect(payloads[0].user).toBe('user:default/alice');
    expect(payloads[0].conversation_id).toBe('');
    expect(payloads[0].inputs.locale).toBe('en');
    expect(payloads[0].inputs.backstage_context).toContain(
      'component:default/payments',
    );
    expect(payloads[0].inputs.backstage_context).toContain(
      'Payments API owned by team-checkout',
    );

    const text1 = turn1
      .filter(
        (e): e is Extract<ExternalRuntimeEvent, { type: 'text.delta' }> =>
          e.type === 'text.delta',
      )
      .map(e => e.text)
      .join('');
    expect(text1).toBe('Payments API is owned by team-checkout.');
    expect(turn1).toContainEqual({
      type: 'reasoning.delta',
      text: 'Checking payments overview...',
    });

    // Second turn: inputs must be empty, conversation_id must be preserved
    const turn2 = await collect(
      runtime.runTurn(
        makeTurnInput({
          isFirstTurn: false,
          message: { text: 'What SLA does it have?' },
          thread: { externalConversationId: 'dify-conv-1' },
        }),
      ),
    );
    expect(payloads[1].conversation_id).toBe('dify-conv-1');
    expect(payloads[1].inputs).toEqual({});
    expect(turn2).toContainEqual({
      type: 'text.delta',
      text: 'Follow-up answer.',
    });
  });

  it('supports blocking response_mode', async () => {
    const fetchImpl: typeof fetch = jest.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.response_mode).toBe('blocking');
      return new Response(
        JSON.stringify({
          conversation_id: 'dify-block-1',
          task_id: 'dify-task-b1',
          answer: 'Blocking response text.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const runtime = createDifyAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const events = await collect(
      runtime.runTurn(
        makeTurnInput({
          options: {
            baseUrl: 'https://api.dify.ai',
            apiKey: 'app-dify-secret-123',
            responseMode: 'blocking',
          },
        }),
      ),
    );

    expect(events).toEqual([
      {
        type: 'thread.state',
        externalConversationId: 'dify-block-1',
        externalTaskId: '',
        awaitingInput: false,
      },
      { type: 'text.delta', text: 'Blocking response text.' },
    ]);
  });

  it('calls POST /v1/chat-messages/{task_id}/stop on cancel()', async () => {
    const calls: { url: string; body: any; auth: string | null }[] = [];

    const fetchImpl: typeof fetch = jest.fn(async (url, init) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body)),
        auth: new Headers(init?.headers).get('authorization'),
      });
      return new Response(JSON.stringify({ result: 'success' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const runtime = createDifyAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    await runtime.cancel?.({
      externalTaskId: 'task-stop-42',
      options: {
        baseUrl: 'https://api.dify.ai',
        apiKey: 'app-dify-secret-123',
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.dify.ai/v1/chat-messages/task-stop-42/stop',
    );
    expect(calls[0].auth).toBe('Bearer app-dify-secret-123');
    expect(calls[0].body.user).toBe('backstage');
  });

  it('blocks SSRF baseUrls and redacts apiKey from error logs', async () => {
    const secret = 'app-dify-super-secret-xyz';
    const fetchImpl: typeof fetch = jest.fn(async () => {
      throw new Error(`Unauthorized Bearer ${secret}`);
    });
    const logger = mockServices.logger.mock();
    const runtime = createDifyAgentRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    // SSRF block before fetch
    await expect(
      collect(
        runtime.runTurn(
          makeTurnInput({
            options: {
              baseUrl: 'http://169.254.169.254',
              apiKey: secret,
            },
          }),
        ),
      ),
    ).rejects.toThrow('Dify upstream request failed');
    expect(fetchImpl).not.toHaveBeenCalled();

    // Upstream error redacts secret
    await expect(
      collect(
        runtime.runTurn(
          makeTurnInput({
            options: {
              baseUrl: 'https://api.dify.ai',
              apiKey: secret,
            },
          }),
        ),
      ),
    ).rejects.toThrow('Dify upstream request failed');

    const lastCallMeta = (logger.error as jest.Mock).mock.calls[1][1];
    expect(JSON.stringify(lastCallMeta)).not.toContain(secret);
    expect(lastCallMeta.error).toContain('[REDACTED]');
  });
});
