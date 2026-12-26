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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
  ExternalRuntimeAsyncTaskStatus,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  buildAuthHeaders,
  collectSecrets,
  parseWorkflowRuntimeOptions,
  sanitizeErrorForLog,
  type WorkflowRuntimeOptions,
} from './config';
import { safeFetchRequest, urlForLog, type DnsLookupFn } from './ssrf';

/**
 * Runtime identifier registered by {@link aiChatWorkflowModule}.
 * Referenced via `aiChat.agents.<id>.runtime: workflow-webhook`.
 *
 * @public
 */
export const WORKFLOW_WEBHOOK_RUNTIME_ID = 'workflow-webhook';

/**
 * Optional dependencies for {@link createWorkflowWebhookRuntime}.
 *
 * @public
 */
export type WorkflowWebhookRuntimeDeps = {
  logger?: LoggerService;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
};

type WorkflowArtifactPayload = {
  name?: string;
  mimeType?: string;
  data: unknown;
};

type WorkflowJsonResponse = {
  status?: string;
  text?: string;
  answer?: string;
  reply?: string;
  taskId?: string;
  source?: string;
  detailUrl?: string;
  summary?: string;
  ids?: {
    workflowId?: string;
    runId?: string;
    namespace?: string;
  };
  artifact?: WorkflowArtifactPayload;
  artifacts?: WorkflowArtifactPayload[];
  externalConversationId?: string;
  externalTaskId?: string;
  awaitingInput?: boolean;
  state?: Record<string, unknown>;
};

const ASYNC_STATUS_MAP: Record<string, ExternalRuntimeAsyncTaskStatus> = {
  submitted: 'submitted',
  pending: 'submitted',
  queued: 'submitted',
  accepted: 'submitted',
  working: 'working',
  running: 'working',
  in_progress: 'working',
  'in-progress': 'working',
  'input-required': 'input-required',
  input_required: 'input-required',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildRequestBody(input: AgentRuntimeTurnInput) {
  return {
    sessionId: input.sessionId,
    runId: input.runId,
    agentId: input.agentId,
    isFirstTurn: input.isFirstTurn,
    userEntityRef: input.context.userEntityRef,
    message: {
      text: input.message.text,
    },
    context: {
      ...(input.context.sessionEntityRef !== undefined && {
        sessionEntityRef: input.context.sessionEntityRef,
      }),
      ...(input.context.page !== undefined && { page: input.context.page }),
      ...(input.context.entitySummary !== undefined && {
        entitySummary: input.context.entitySummary,
      }),
      ...(input.context.references !== undefined && {
        references: input.context.references,
      }),
    },
    ...(input.thread?.externalConversationId !== undefined && {
      externalConversationId: input.thread.externalConversationId,
    }),
    ...(input.thread?.externalTaskId !== undefined && {
      externalTaskId: input.thread.externalTaskId,
    }),
  };
}

function formatDetailUrl(
  template: string | undefined,
  taskId: string,
): string | undefined {
  if (!template) return undefined;
  return template.split('{taskId}').join(encodeURIComponent(taskId));
}

function mapAsyncHandoff(
  body: WorkflowJsonResponse,
  options: WorkflowRuntimeOptions,
  fallbackTaskId: string,
): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  const taskId = body.taskId ?? body.externalTaskId ?? fallbackTaskId;
  const rawStatus = body.status?.toLowerCase() ?? 'working';
  const status: ExternalRuntimeAsyncTaskStatus =
    ASYNC_STATUS_MAP[rawStatus] ?? 'working';

  events.push({
    type: 'thread.state',
    ...(body.externalConversationId !== undefined && {
      externalConversationId: body.externalConversationId,
    }),
    externalTaskId: taskId,
    awaitingInput: status === 'input-required',
    ...(body.state !== undefined && { state: body.state }),
  });

  const detailUrl =
    body.detailUrl ?? formatDetailUrl(options.detailUrlTemplate, taskId);

  events.push({
    type: 'async.task',
    source: body.source ?? options.source,
    taskId,
    status,
    ...(detailUrl !== undefined && { detailUrl }),
    ...(body.summary !== undefined && { summary: body.summary }),
    ...(body.ids !== undefined && { ids: body.ids }),
  });

  return events;
}

function mapSyncCompletion(body: WorkflowJsonResponse): ExternalRuntimeEvent[] {
  const events: ExternalRuntimeEvent[] = [];
  if (
    body.externalConversationId !== undefined ||
    body.externalTaskId !== undefined ||
    body.awaitingInput !== undefined ||
    body.state !== undefined
  ) {
    events.push({
      type: 'thread.state',
      ...(body.externalConversationId !== undefined && {
        externalConversationId: body.externalConversationId,
      }),
      ...(body.externalTaskId !== undefined && {
        externalTaskId: body.externalTaskId,
      }),
      ...(body.awaitingInput !== undefined && {
        awaitingInput: body.awaitingInput,
      }),
      ...(body.state !== undefined && { state: body.state }),
    });
  }

  const text = body.text ?? body.answer ?? body.reply;
  if (typeof text === 'string' && text.length > 0) {
    events.push({ type: 'text.delta', text });
  }

  const artifacts: WorkflowArtifactPayload[] = [];
  if (body.artifact) artifacts.push(body.artifact);
  if (Array.isArray(body.artifacts)) artifacts.push(...body.artifacts);
  for (const artifact of artifacts) {
    events.push({
      type: 'artifact',
      ...(artifact.name !== undefined && { name: artifact.name }),
      ...(artifact.mimeType !== undefined && { mimeType: artifact.mimeType }),
      data: artifact.data,
    });
  }

  return events;
}

/**
 * Creates a Sync-first + Async Fallback `AgentRuntime` that dispatches turns
 * directly to a workflow engine webhook without SSE streaming.
 *
 * @public
 */
export function createWorkflowWebhookRuntime(
  deps: WorkflowWebhookRuntimeDeps = {},
): AgentRuntime {
  const baseFetch = deps.fetchImpl ?? globalThis.fetch;

  return {
    id: WORKFLOW_WEBHOOK_RUNTIME_ID,
    capabilities: {
      images: false,
      insertMessage: false,
      cancel: false,
    },

    async *runTurn(
      input: AgentRuntimeTurnInput,
    ): AsyncIterable<ExternalRuntimeEvent> {
      const options = parseWorkflowRuntimeOptions(input.options);
      const secrets = collectSecrets(options.auth);

      const waitController = new AbortController();
      let timedOut = false;

      const onCallerAbort = () => {
        waitController.abort();
      };
      if (input.signal.aborted) {
        return;
      }
      input.signal.addEventListener('abort', onCallerAbort, { once: true });

      const timeoutHandle = setTimeout(() => {
        timedOut = true;
        waitController.abort();
      }, options.syncWaitSeconds * 1000);

      try {
        const response = await safeFetchRequest(
          baseFetch,
          options.endpoint,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/plain',
            },
            body: JSON.stringify(buildRequestBody(input)),
            signal: waitController.signal,
          },
          {
            allowHttp: options.allowHttp,
            allowPrivateNetwork: options.allowPrivateNetwork,
            dnsLookup: deps.dnsLookup,
            authHeaders: buildAuthHeaders(options.auth),
          },
        );

        if (!response.ok) {
          throw new Error(`Workflow endpoint returned HTTP ${response.status}`);
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.includes('application/json')) {
          const text = await response.text();
          if (text.length > 0) {
            yield { type: 'text.delta', text };
          }
          return;
        }

        const rawJson: unknown = await response.json();
        if (!isRecord(rawJson)) {
          throw new Error('Workflow endpoint returned a non-object JSON body');
        }
        const body = rawJson as WorkflowJsonResponse;
        const normalizedStatus = body.status?.toLowerCase();

        if (
          normalizedStatus === 'canceled' ||
          normalizedStatus === 'cancelled'
        ) {
          yield {
            type: 'thread.state',
            ...(body.externalConversationId
              ? { externalConversationId: body.externalConversationId }
              : {}),
            externalTaskId: '',
            awaitingInput: false,
          };
          const cancelText =
            body.text?.trim() ||
            body.answer?.trim() ||
            body.reply?.trim() ||
            body.summary?.trim() ||
            'The remote workflow was canceled.';
          yield { type: 'text.delta', text: cancelText };
          return;
        }

        if (normalizedStatus === 'failed' || normalizedStatus === 'error') {
          throw new Error(`Workflow returned terminal status ${body.status}`);
        }

        if (
          response.status === 202 ||
          (normalizedStatus !== undefined &&
            normalizedStatus in ASYNC_STATUS_MAP)
        ) {
          for (const ev of mapAsyncHandoff(body, options, input.runId)) {
            yield ev;
          }
          return;
        }

        for (const ev of mapSyncCompletion(body)) {
          yield ev;
        }
      } catch (err) {
        if (input.signal.aborted) {
          return;
        }
        if (timedOut) {
          const taskId = input.thread?.externalTaskId ?? input.runId;
          const detailUrl = formatDetailUrl(options.detailUrlTemplate, taskId);
          yield {
            type: 'thread.state',
            externalTaskId: taskId,
            awaitingInput: false,
          };
          yield {
            type: 'async.task',
            source: options.source,
            taskId,
            status: 'working',
            ...(detailUrl !== undefined && { detailUrl }),
            summary:
              'Workflow did not finish within the synchronous wait window and continues in the background.',
          };
          return;
        }

        deps.logger?.error('Workflow webhook runtime turn failed', {
          agentId: input.agentId,
          sessionId: input.sessionId,
          runId: input.runId,
          endpoint: urlForLog(options.endpoint),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('Workflow upstream request failed');
      } finally {
        clearTimeout(timeoutHandle);
        input.signal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}
