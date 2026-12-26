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
import { createWorkflowWebhookRuntime } from './workflowRuntime';

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

function makeTurnInput(
  overrides: Partial<AgentRuntimeTurnInput> = {},
): AgentRuntimeTurnInput {
  return {
    sessionId: 'sess-wf-1',
    runId: 'run-wf-1',
    agentId: 'ops-workflow',
    message: { text: 'Restart staging workers' },
    isFirstTurn: true,
    context: {
      userEntityRef: 'user:default/alice',
      sessionEntityRef: 'component:default/worker-svc',
      entitySummary: 'Worker service in staging',
    },
    options: {
      endpoint: 'https://workflows.example.com/hooks/ops',
      syncWaitSeconds: 5,
      source: 'ops-engine',
      auth: { type: 'bearer', token: 'wf-secret-token-777' },
      detailUrlTemplate: 'https://workflows.example.com/runs/{taskId}',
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

describe('createWorkflowWebhookRuntime', () => {
  it('returns immediate text and artifacts when workflow completes within syncWaitSeconds', async () => {
    let seenHeaders: Headers | undefined;
    let seenBody: any;

    const fetchImpl: typeof fetch = jest.fn(async (_url, init) => {
      seenHeaders = new Headers(init?.headers);
      seenBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          status: 'completed',
          text: 'Restarted 3 staging workers.',
          externalConversationId: 'wf-conv-1',
          artifact: {
            name: 'restart-summary.json',
            mimeType: 'application/json',
            data: { restarted: 3 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const runtime = createWorkflowWebhookRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const events = await collect(runtime.runTurn(makeTurnInput()));

    expect(seenHeaders?.get('authorization')).toBe(
      'Bearer wf-secret-token-777',
    );
    expect(seenBody.userEntityRef).toBe('user:default/alice');
    expect(seenBody.context.sessionEntityRef).toBe(
      'component:default/worker-svc',
    );
    expect(events).toEqual([
      { type: 'thread.state', externalConversationId: 'wf-conv-1' },
      { type: 'text.delta', text: 'Restarted 3 staging workers.' },
      {
        type: 'artifact',
        name: 'restart-summary.json',
        mimeType: 'application/json',
        data: { restarted: 3 },
      },
    ]);
  });

  it('hands off to async.task when workflow returns HTTP 202 in-progress', async () => {
    const fetchImpl: typeof fetch = jest.fn(async () => {
      return new Response(
        JSON.stringify({
          status: 'working',
          taskId: 'wf-run-900',
          detailUrl: 'https://workflows.example.com/runs/wf-run-900',
          summary: 'Provisioning cluster nodes...',
          ids: { workflowId: 'provision-cluster', runId: 'wf-run-900' },
        }),
        { status: 202, headers: { 'content-type': 'application/json' } },
      );
    });

    const runtime = createWorkflowWebhookRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const events = await collect(runtime.runTurn(makeTurnInput()));

    expect(events).toEqual([
      {
        type: 'thread.state',
        externalTaskId: 'wf-run-900',
        awaitingInput: false,
      },
      {
        type: 'async.task',
        source: 'ops-engine',
        taskId: 'wf-run-900',
        status: 'working',
        detailUrl: 'https://workflows.example.com/runs/wf-run-900',
        summary: 'Provisioning cluster nodes...',
        ids: { workflowId: 'provision-cluster', runId: 'wf-run-900' },
      },
    ]);
  });

  it('falls back to async.task when request exceeds syncWaitSeconds', async () => {
    const fetchImpl: typeof fetch = jest.fn(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const runtime = createWorkflowWebhookRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger: mockServices.logger.mock(),
    });

    const events = await collect(
      runtime.runTurn(
        makeTurnInput({
          options: {
            endpoint: 'https://workflows.example.com/hooks/slow',
            syncWaitSeconds: 0.05,
            source: 'ops-engine',
            detailUrlTemplate: 'https://workflows.example.com/runs/{taskId}',
          },
        }),
      ),
    );

    expect(events).toEqual([
      {
        type: 'thread.state',
        externalTaskId: 'run-wf-1',
        awaitingInput: false,
      },
      {
        type: 'async.task',
        source: 'ops-engine',
        taskId: 'run-wf-1',
        status: 'working',
        detailUrl: 'https://workflows.example.com/runs/run-wf-1',
        summary:
          'Workflow did not finish within the synchronous wait window and continues in the background.',
      },
    ]);
  });

  it('blocks SSRF endpoints targeting private or metadata networks', async () => {
    const fetchImpl = jest.fn();
    const logger = mockServices.logger.mock();
    const runtime = createWorkflowWebhookRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    await expect(
      collect(
        runtime.runTurn(
          makeTurnInput({
            options: {
              endpoint: 'http://169.254.169.254/latest/meta-data/',
            },
          }),
        ),
      ),
    ).rejects.toThrow('Workflow upstream request failed');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('redacts configured credentials from error logs under O-01 boundary', async () => {
    const secret = 'wf-super-secret-999';
    const fetchImpl: typeof fetch = jest.fn(async () => {
      throw new Error(`Rejected Bearer ${secret}`);
    });
    const logger = mockServices.logger.mock();
    const runtime = createWorkflowWebhookRuntime({
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
      logger,
    });

    await expect(
      collect(
        runtime.runTurn(
          makeTurnInput({
            options: {
              endpoint: 'https://workflows.example.com/hooks/ops',
              auth: { type: 'bearer', token: secret },
            },
          }),
        ),
      ),
    ).rejects.toThrow('Workflow upstream request failed');

    expect(logger.error).toHaveBeenCalledTimes(1);
    const meta = (logger.error as jest.Mock).mock.calls[0][1];
    expect(JSON.stringify(meta)).not.toContain(secret);
    expect(meta.error).toContain('[REDACTED]');
  });

  it.each(['canceled', 'cancelled'])(
    'treats remote workflow status %s as cancellation text rather than a failure',
    async status => {
      const fetchImpl: typeof fetch = jest.fn(async () => {
        return new Response(
          JSON.stringify({
            status,
            summary: 'Canceled by operator.',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      });
      const logger = mockServices.logger.mock();
      const runtime = createWorkflowWebhookRuntime({
        fetchImpl,
        dnsLookup: PUBLIC_DNS,
        logger,
      });

      const events = await collect(
        runtime.runTurn(
          makeTurnInput({
            options: { endpoint: 'https://workflows.example.com/hooks/ops' },
          }),
        ),
      );
      expect(events).toEqual([
        {
          type: 'thread.state',
          externalTaskId: '',
          awaitingInput: false,
        },
        {
          type: 'text.delta',
          text: 'Canceled by operator.',
        },
      ]);
      expect(logger.error).not.toHaveBeenCalled();
    },
  );
});
