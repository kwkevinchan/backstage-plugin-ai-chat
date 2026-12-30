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

import { randomUUID } from 'node:crypto';
import type {
  BackstageCredentials,
  LoggerService,
  RootConfigService,
} from '@backstage/backend-plugin-api';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { InputError } from '@backstage/errors';
import type { AiChatTokenExchangeHandle } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  Role,
  TaskState,
  type Artifact,
  type Message,
  type SendMessageRequest,
} from '@a2a-js/sdk';
import { A2AAuthRequiredError, A2AAuthResolver } from './A2AAuthResolver';
import { createA2AClientResolver, isTaskResult } from './a2aClient';
import {
  collectSecrets,
  parseA2ATargetOptions,
  sanitizeErrorForLog,
  type A2ARuntimeOptions,
} from './config';
import { urlForLog, type DnsLookupFn } from './ssrf';

/**
 * Configuration for one allowlisted A2A target callable through the
 * `a2a:send-message` and `a2a:get-task` Backstage Actions.
 *
 * @public
 */
export type A2AActionTarget = A2ARuntimeOptions & {
  /**
   * Optional URL template used to build `detailUrl` for a task
   * (for example `https://agent.example.com/tasks/{taskId}`).
   */
  detailUrlTemplate?: string;
};

/**
 * Dependencies for {@link registerA2AActions}.
 *
 * @public
 */
export type RegisterA2AActionsDeps = {
  actionsRegistry: ActionsRegistryService;
  targets: Readonly<Record<string, A2AActionTarget>>;
  logger?: LoggerService;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
  /**
   * Token exchange handle. The actions do not pass the IdP token of the user,
   * so targets read from configuration cannot use `oauth2-token-exchange`.
   */
  tokenExchange?: AiChatTokenExchangeHandle;
};

type NormalizedA2AStatus =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'completed'
  | 'failed'
  | 'canceled';

type NormalizedArtifact = {
  name: string;
  mimeType?: string;
  text?: string;
  url?: string;
};

function normalizeTaskState(state: TaskState | undefined): NormalizedA2AStatus {
  switch (state) {
    case TaskState.TASK_STATE_SUBMITTED:
      return 'submitted';
    case TaskState.TASK_STATE_WORKING:
      return 'working';
    case TaskState.TASK_STATE_INPUT_REQUIRED:
    case TaskState.TASK_STATE_AUTH_REQUIRED:
      return 'input-required';
    case TaskState.TASK_STATE_COMPLETED:
      return 'completed';
    case TaskState.TASK_STATE_CANCELED:
      return 'canceled';
    case TaskState.TASK_STATE_FAILED:
    case TaskState.TASK_STATE_REJECTED:
      return 'failed';
    default:
      return 'working';
  }
}

function extractTextFromMessage(message: Message | undefined): string {
  if (!message) return '';
  const chunks: string[] = [];
  for (const part of message.parts) {
    if (part.content?.$case === 'text' && part.content.value.length > 0) {
      chunks.push(part.content.value);
    }
  }
  return chunks.join('\n').trim();
}

function mapArtifacts(
  artifacts: readonly Artifact[] | undefined,
): NormalizedArtifact[] {
  if (!artifacts || artifacts.length === 0) return [];
  const out: NormalizedArtifact[] = [];
  for (const artifact of artifacts) {
    const name = artifact.name || artifact.artifactId || 'artifact';
    for (const part of artifact.parts) {
      if (!part.content) continue;
      if (part.content.$case === 'text') {
        out.push({
          name,
          mimeType: part.mediaType || 'text/plain',
          text: part.content.value,
        });
      } else if (part.content.$case === 'url') {
        out.push({
          name,
          ...(part.mediaType ? { mimeType: part.mediaType } : {}),
          url: part.content.value,
        });
      } else if (part.content.$case === 'data') {
        out.push({
          name,
          mimeType: part.mediaType || 'application/json',
          text: JSON.stringify(part.content.value),
        });
      }
    }
  }
  return out;
}

function formatDetailUrl(
  template: string | undefined,
  taskId: string,
): string | undefined {
  if (!template || !taskId) return undefined;
  return template.split('{taskId}').join(encodeURIComponent(taskId));
}

/**
 * Reads allowlisted A2A targets from `aiChat.a2a.targets.<id>` in Backstage
 * configuration.
 *
 * @public
 */
export function readA2ATargetsFromConfig(
  config: RootConfigService,
): Readonly<Record<string, A2AActionTarget>> {
  const block = config
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('a2a')
    ?.getOptionalConfig('targets');
  if (!block) return {};

  const targets: Record<string, A2AActionTarget> = {};
  for (const id of block.keys()) {
    const raw = block.get<Record<string, unknown>>(id);
    const parsed = parseA2ATargetOptions(raw, id);
    const detailUrlTemplate =
      typeof raw.detailUrlTemplate === 'string' &&
      raw.detailUrlTemplate.trim().length > 0
        ? raw.detailUrlTemplate.trim()
        : undefined;
    targets[id] = {
      ...parsed,
      ...(detailUrlTemplate !== undefined && { detailUrlTemplate }),
    };
  }
  return targets;
}

function createActionTimeout(
  timeoutSeconds: number,
  callerSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) {
    controller.abort();
  } else if (callerSignal) {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(
      new Error(`A2A action timed out after ${timeoutSeconds}s`),
    );
  }, timeoutSeconds * 1000);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

function userRefFromCredentials(
  credentials: BackstageCredentials | undefined,
): string | undefined {
  const principal = credentials?.principal as
    | { type?: string; userEntityRef?: string }
    | undefined;
  if (
    principal?.type === 'user' &&
    typeof principal.userEntityRef === 'string' &&
    principal.userEntityRef.trim().length > 0
  ) {
    return principal.userEntityRef.trim();
  }
  return undefined;
}

/** The metadata keys that tell the remote agent about Backstage itself. */
const RESERVED_METADATA_KEY = /^(backstage|aichat)/i;

/** Refuses an input that speaks for Backstage or for another user. */
function assertOwnIdentity(
  metadata: Record<string, unknown> | undefined,
  envelope: Record<string, unknown> | undefined,
  userRef: string | undefined,
): void {
  const reserved = Object.keys(metadata ?? {}).filter(key =>
    RESERVED_METADATA_KEY.test(key),
  );
  if (reserved.length > 0) {
    throw new InputError(
      `metadata cannot set ${reserved.join(
        ', ',
      )}: keys that start with "backstage" or "aiChat" are reserved`,
    );
  }
  if (envelope?.requestedBy !== undefined && envelope.requestedBy !== userRef) {
    throw new InputError('aiChat.requestedBy must be the calling user');
  }
}

/**
 * Registers the `a2a:send-message` (write), `a2a:get-task` (read-only), and
 * `a2a:cancel-task` (write) Backstage Actions backed by `@a2a-js/sdk` with
 * target allowlisting, SSRF protection, unified enterprise authentication,
 * per-target timeouts, Agent Card caching, and O-01 error redaction.
 *
 * @public
 */
export function registerA2AActions(deps: RegisterA2AActionsDeps): void {
  const authResolver = new A2AAuthResolver({
    fetchImpl: deps.fetchImpl,
    dnsLookup: deps.dnsLookup,
    now: deps.now,
    tokenExchange: deps.tokenExchange,
  });
  registerA2AActionsWithAuth(deps, authResolver);
}

/** Package-internal factory sharing a single {@link A2AAuthResolver} with the A2A runtime. */
export function registerA2AActionsWithAuth(
  deps: RegisterA2AActionsDeps,
  authResolver: A2AAuthResolver,
): void {
  const resolveCardAndClient = createA2AClientResolver({
    fetchImpl: deps.fetchImpl,
    dnsLookup: deps.dnsLookup,
    now: deps.now,
    authResolver,
  });

  function resolveTarget(targetId: string): A2AActionTarget {
    if (!Object.prototype.hasOwnProperty.call(deps.targets, targetId)) {
      throw new Error(
        `Unknown A2A target "${targetId}". Only preconfigured targets are allowed.`,
      );
    }
    return deps.targets[targetId];
  }

  const targetNames = Object.keys(deps.targets);
  const targetListHint =
    targetNames.length > 0
      ? ` Allowed targets: ${targetNames.join(', ')}.`
      : '';

  deps.actionsRegistry.register({
    name: 'a2a:send-message',
    title: 'Send message to an A2A agent',
    description: `Dispatches a task or message to a preconfigured external A2A agent and returns immediately with the task reference.${targetListHint}`,
    attributes: {
      readOnly: false,
      idempotent: false,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          target: z
            .string()
            .min(1)
            .describe('Configured A2A target id from aiChat.a2a.targets.'),
          message: z
            .string()
            .min(1)
            .describe('Instruction or message text for the A2A agent.'),
          contextId: z.string().optional(),
          taskId: z.string().optional(),
          metadata: z.record(z.unknown()).optional(),
          aiChat: z.record(z.unknown()).optional(),
          aiChatGrant: z.string().optional(),
        }),
      output: z =>
        z.object({
          target: z.string(),
          taskId: z.string(),
          contextId: z.string().optional(),
          status: z.string(),
          summary: z.string().optional(),
          detailUrl: z.string().optional(),
          artifacts: z
            .array(
              z.object({
                name: z.string(),
                mimeType: z.string().optional(),
                text: z.string().optional(),
                url: z.string().optional(),
              }),
            )
            .optional(),
        }),
    },
    action: async ctx => {
      const { input } = ctx;
      const target = resolveTarget(input.target);
      const secrets = collectSecrets(target.auth);
      const callerSignal = (ctx as { signal?: AbortSignal }).signal;
      const userRef = userRefFromCredentials(ctx.credentials);
      const envelope = input.aiChat as Record<string, unknown> | undefined;
      assertOwnIdentity(input.metadata, envelope, userRef);
      const { signal, cleanup } = createActionTimeout(
        target.timeoutSeconds ?? 30,
        callerSignal,
      );

      try {
        const { client } = await resolveCardAndClient(target, {
          targetId: input.target,
          userRef,
          signal,
        });
        const metadata: Record<string, unknown> = {
          ...(input.metadata ?? {}),
          ...(envelope !== undefined && { aiChat: envelope }),
          ...(input.aiChatGrant !== undefined && {
            aiChatGrant: input.aiChatGrant,
          }),
          // Who calls comes from the credentials, never from the input.
          ...(userRef !== undefined && { backstageUserRef: userRef }),
        };

        const request: SendMessageRequest = {
          tenant: '',
          message: {
            messageId: randomUUID(),
            contextId: input.contextId ?? '',
            taskId: input.taskId ?? '',
            role: Role.ROLE_USER,
            parts: [
              {
                content: { $case: 'text', value: input.message },
                metadata: undefined,
                filename: '',
                mediaType: 'text/plain',
              },
            ],
            metadata,
            extensions: [],
            referenceTaskIds: [],
          },
          configuration: {
            acceptedOutputModes: [
              'text/plain',
              'text/markdown',
              'application/json',
            ],
            taskPushNotificationConfig: undefined,
            returnImmediately: true,
          },
          metadata,
        };

        const result = await client.sendMessage(request, { signal });

        if (isTaskResult(result)) {
          const summary = extractTextFromMessage(result.status?.message);
          const detailUrl = formatDetailUrl(
            target.detailUrlTemplate,
            result.id,
          );
          const artifacts = mapArtifacts(result.artifacts);
          return {
            output: {
              target: input.target,
              taskId: result.id,
              ...(result.contextId ? { contextId: result.contextId } : {}),
              status: normalizeTaskState(result.status?.state),
              ...(summary ? { summary } : {}),
              ...(detailUrl ? { detailUrl } : {}),
              ...(artifacts.length > 0 ? { artifacts } : {}),
            },
          };
        }

        const taskId = result.taskId || result.messageId;
        const summary = extractTextFromMessage(result);
        const detailUrl = formatDetailUrl(target.detailUrlTemplate, taskId);
        return {
          output: {
            target: input.target,
            taskId,
            ...(result.contextId ? { contextId: result.contextId } : {}),
            status: 'completed',
            ...(summary ? { summary } : {}),
            ...(detailUrl ? { detailUrl } : {}),
          },
        };
      } catch (err) {
        if (err instanceof A2AAuthRequiredError) {
          throw err;
        }
        deps.logger?.error('A2A send-message action failed', {
          target: input.target,
          endpoint: urlForLog(target.agentCardUrl),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('A2A upstream request failed');
      } finally {
        cleanup();
      }
    },
  });

  deps.actionsRegistry.register({
    name: 'a2a:get-task',
    title: 'Get status of an A2A task',
    description: `Reads the current status and artifacts of a task on a preconfigured A2A agent.${targetListHint}`,
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          target: z
            .string()
            .min(1)
            .describe('Configured A2A target id from aiChat.a2a.targets.'),
          taskId: z.string().min(1).describe('Task id returned by A2A.'),
        }),
      output: z =>
        z.object({
          target: z.string(),
          taskId: z.string(),
          contextId: z.string().optional(),
          status: z.string(),
          summary: z.string().optional(),
          error: z.string().optional(),
          inputRequired: z.boolean().optional(),
          detailUrl: z.string().optional(),
          artifacts: z
            .array(
              z.object({
                name: z.string(),
                mimeType: z.string().optional(),
                text: z.string().optional(),
                url: z.string().optional(),
              }),
            )
            .optional(),
        }),
    },
    action: async ctx => {
      const { input } = ctx;
      const target = resolveTarget(input.target);
      const secrets = collectSecrets(target.auth);
      const callerSignal = (ctx as { signal?: AbortSignal }).signal;
      const userRef = userRefFromCredentials(ctx.credentials);
      const { signal, cleanup } = createActionTimeout(
        target.timeoutSeconds ?? 30,
        callerSignal,
      );

      try {
        const { client } = await resolveCardAndClient(target, {
          targetId: input.target,
          userRef,
          signal,
        });
        const task = await client.getTask(
          {
            tenant: '',
            id: input.taskId,
            historyLength: 0,
          },
          { signal },
        );

        const status = normalizeTaskState(task.status?.state);
        const messageText = extractTextFromMessage(task.status?.message);
        const isFailed = status === 'failed';
        const inputRequired = status === 'input-required';
        const detailUrl = formatDetailUrl(target.detailUrlTemplate, task.id);
        const artifacts = mapArtifacts(task.artifacts);

        return {
          output: {
            target: input.target,
            taskId: task.id,
            ...(task.contextId ? { contextId: task.contextId } : {}),
            status,
            ...(!isFailed && messageText ? { summary: messageText } : {}),
            ...(isFailed && messageText ? { error: messageText } : {}),
            ...(inputRequired ? { inputRequired: true } : {}),
            ...(detailUrl ? { detailUrl } : {}),
            ...(artifacts.length > 0 ? { artifacts } : {}),
          },
        };
      } catch (err) {
        if (err instanceof A2AAuthRequiredError) {
          throw err;
        }
        deps.logger?.error('A2A get-task action failed', {
          target: input.target,
          taskId: input.taskId,
          endpoint: urlForLog(target.agentCardUrl),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('A2A upstream request failed');
      } finally {
        cleanup();
      }
    },
  });

  deps.actionsRegistry.register({
    name: 'a2a:cancel-task',
    title: 'Cancel an A2A task',
    description: `Requests cancellation of a running or queued task on a preconfigured A2A agent.${targetListHint}`,
    attributes: {
      readOnly: false,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          target: z
            .string()
            .min(1)
            .describe('Configured A2A target id from aiChat.a2a.targets.'),
          taskId: z.string().min(1).describe('Task id returned by A2A.'),
        }),
      output: z =>
        z.object({
          target: z.string(),
          taskId: z.string(),
          contextId: z.string().optional(),
          status: z.string(),
          summary: z.string().optional(),
          detailUrl: z.string().optional(),
        }),
    },
    action: async ctx => {
      const { input } = ctx;
      const target = resolveTarget(input.target);
      const secrets = collectSecrets(target.auth);
      const callerSignal = (ctx as { signal?: AbortSignal }).signal;
      const userRef = userRefFromCredentials(ctx.credentials);
      const { signal, cleanup } = createActionTimeout(
        target.timeoutSeconds ?? 30,
        callerSignal,
      );

      try {
        const { client } = await resolveCardAndClient(target, {
          targetId: input.target,
          userRef,
          signal,
        });
        const task = await client.cancelTask(
          {
            tenant: '',
            id: input.taskId,
            metadata: undefined,
          },
          { signal },
        );

        const status = normalizeTaskState(task.status?.state);
        const summary = extractTextFromMessage(task.status?.message);
        const detailUrl = formatDetailUrl(target.detailUrlTemplate, task.id);

        return {
          output: {
            target: input.target,
            taskId: task.id,
            ...(task.contextId ? { contextId: task.contextId } : {}),
            status,
            ...(summary ? { summary } : {}),
            ...(detailUrl ? { detailUrl } : {}),
          },
        };
      } catch (err) {
        if (err instanceof A2AAuthRequiredError) {
          throw err;
        }
        deps.logger?.error('A2A cancel-task action failed', {
          target: input.target,
          taskId: input.taskId,
          endpoint: urlForLog(target.agentCardUrl),
          error: sanitizeErrorForLog(err, secrets),
        });
        throw new Error('A2A upstream request failed');
      } finally {
        cleanup();
      }
    },
  });
}
