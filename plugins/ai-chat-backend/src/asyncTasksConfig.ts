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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import type { JsonObject } from '@backstage/types';
import Ajv from 'ajv';
import {
  ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  ASYNC_TASK_STATUSES,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { matchesActionPattern } from './domain/toolset';

const SOURCE_ID = /^[a-z][a-z0-9-]{0,63}$/;
const ACTION_ID = /^[A-Za-z0-9_.:-]+$/;
const ACTION_PATTERN = /^[A-Za-z0-9_.:*-]+$/;
const POINTER = /^\/(?:[A-Za-z0-9_.~-]+)(?:\/[A-Za-z0-9_.~-]+)*$/;
const STATUS_VALUES: ReadonlySet<string> = new Set(ASYNC_TASK_STATUSES);

const DEFAULT_MAX_TASKS = 8;
const DEFAULT_SUMMARY_CHARS = 500;
const DEFAULT_INTERVAL_SECONDS = 30;
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_POLL_PER_MINUTE = 60;

/** Where one field of an action output is read, as a JSON pointer. */
export type AsyncTaskOutputPaths = {
  taskId: string;
  detailUrl?: string;
  ids: {
    workflowId?: string;
    runId?: string;
    namespace?: string;
  };
};

/** Where the status action's output is read. */
export type AsyncTaskStatusOutputPaths = {
  status?: string;
  summary?: string;
  error?: string;
  detailUrl?: string;
  awaited?: string;
  inputRequired?: string;
  continuedAsNewRunId?: string;
  progressCurrent?: string;
  progressCompleted?: string;
  progressTotal?: string;
  progressPercent?: string;
  artifacts?: string;
};

/**
 * One configured source of long-running tasks. Dispatch and status still go
 * through the actions gateway. `preset: temporal` fills the paths for
 * `temporal:start-workflow` and `temporal:get-workflow`.
 */
export type AsyncTaskSourceConfig = {
  id: string;
  /** Action ids or patterns. A call of one of these dispatches a task. */
  dispatchActions: readonly string[];
  /** Read-only action that returns the status. It is not a dispatch action. */
  statusAction: string;
  /**
   * JSON pointer where the chat writes the envelope inside the start input.
   * For the Temporal preset this is `/args/aiChat`.
   */
  envelopeKey: string;
  /**
   * JSON pointer of an argument list inside the start input. Set by the
   * Temporal preset (`/args`), where an array is the argument list and any
   * other value is the only argument. When the envelope or the grant slot is
   * inside it and the value is not an object, the chat appends one object as
   * the last argument and writes the slots there.
   */
  argumentsPointer?: string;
  /**
   * JSON pointer where a human-identity grant is written, when that mode is
   * on. The model cannot set this value. For the Temporal preset this is
   * `/args/aiChatGrant`.
   */
  grantKey?: string;
  startOutput: AsyncTaskOutputPaths;
  /**
   * Status-action input keys, each a JSON pointer into the stored snapshot.
   * For the Temporal preset: namespace, workflowId and runId from `ids`.
   */
  statusInput: Readonly<Record<string, string>>;
  statusOutput: AsyncTaskStatusOutputPaths;
  /**
   * Status text from the action to an A2A state. `Running` and `Paused` become `working`,
   * `Completed` becomes `completed`, `Failed`, `TimedOut` and `Terminated`
   * become `failed`, `Canceled` becomes `canceled`. `ContinuedAsNew` stays
   * `working` and the chat follows `continuedAsNewRunId` once.
   */
  statusMap: Readonly<Record<string, AsyncTaskStatus>>;
  humanIdentity: {
    enabled: boolean;
    secret?: string;
    ttlSeconds: number;
    audience?: string;
    /** JSON pointer into the start input. The grant is bound to that task id. */
    taskIdPath?: string;
  };
  /**
   * When true, a session with auto approval on may approve this source's
   * dispatch without asking. Off unless the source sets it.
   */
  allowAutoApprove?: boolean;
  /**
   * JSON pointer into the status output. A truthy value means the task is
   * waiting for the initiator to sign in again.
   */
  reauthPointer?: string;
  /**
   * A button next to the composer that starts this source without the model.
   * Absent unless the source sets it.
   */
  directStart?: DirectStartConfig;
  refresh: {
    maxTasksPerRun: number;
    maxSummaryChars: number;
    minIntervalSeconds: number;
    timeoutMs: number;
  };
  polling: {
    maxPerMinute: number;
  };
};

/** A form the user fills in to start a task without the model. */
export type DirectStartConfig = {
  title: string;
  inputSchema: JsonObject;
  /** Exact dispatch action. The first exact action is used when omitted. */
  dispatchAction?: string;
  /** Shallow-merged under the user's input. Nested objects are replaced. */
  defaults?: JsonObject;
};

export type AsyncTasksConfig = {
  sources: readonly AsyncTaskSourceConfig[];
};

/** Reads `aiChat.asyncTasks`. No block means no long-running tasks. */
export function readAsyncTasks(root: Config): AsyncTasksConfig {
  const block = root
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('asyncTasks');
  if (!block) return { sources: [] };
  const sources = block.keys().map(id => readSource(block.getConfig(id), id));
  assertNoOverlap(sources);
  return { sources };
}

/**
 * The paths for the public Temporal plugin actions. `temporal:start-workflow`
 * dispatches. `temporal:get-workflow` is the status action. `workflowUrl`
 * becomes `detailUrl`. An explicit field on the source replaces the preset.
 */
export function temporalAsyncTaskPreset(): Omit<AsyncTaskSourceConfig, 'id'> {
  return {
    dispatchActions: ['temporal:start-workflow'],
    statusAction: 'temporal:get-workflow',
    envelopeKey: '/args/aiChat',
    grantKey: '/args/aiChatGrant',
    argumentsPointer: '/args',
    startOutput: {
      taskId: '/workflowId',
      detailUrl: '/workflowUrl',
      ids: {
        workflowId: '/workflowId',
        runId: '/runId',
        namespace: '/namespace',
      },
    },
    statusInput: {
      namespace: '/ids/namespace',
      workflowId: '/ids/workflowId',
      runId: '/ids/runId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/failure/message',
      detailUrl: '/workflowUrl',
      awaited: '/awaited',
      inputRequired: '/inputRequired',
      continuedAsNewRunId: '/continuedAsNewRunId',
      progressCurrent: '/steps/current',
      progressCompleted: '/steps/completed',
      progressTotal: '/steps/seen',
      progressPercent: '/progress/percent',
      artifacts: '/artifacts',
    },
    statusMap: {
      Running: 'working',
      Paused: 'working',
      Completed: 'completed',
      Failed: 'failed',
      TimedOut: 'failed',
      Terminated: 'failed',
      Canceled: 'canceled',
      Cancelled: 'canceled',
      ContinuedAsNew: 'working',
      Waiting: 'input-required',
      WaitingForApproval: 'input-required',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
      taskIdPath: '/workflowId',
    },
    allowAutoApprove: false,
    refresh: {
      maxTasksPerRun: DEFAULT_MAX_TASKS,
      maxSummaryChars: DEFAULT_SUMMARY_CHARS,
      minIntervalSeconds: DEFAULT_INTERVAL_SECONDS,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    },
    polling: {
      maxPerMinute: DEFAULT_POLL_PER_MINUTE,
    },
  };
}

/**
 * The paths for the A2A actions (`ai-chat:a2a:send-message` and
 * `ai-chat:a2a:get-task`) registered by
 * `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`.
 * An explicit field on the source replaces the preset.
 */
export function a2aAsyncTaskPreset(): Omit<AsyncTaskSourceConfig, 'id'> {
  return {
    dispatchActions: ['ai-chat:a2a:send-message'],
    statusAction: 'ai-chat:a2a:get-task',
    envelopeKey: '/aiChat',
    grantKey: '/aiChatGrant',
    startOutput: {
      taskId: '/taskId',
      detailUrl: '/detailUrl',
      ids: {
        namespace: '/target',
        workflowId: '/contextId',
      },
    },
    statusInput: {
      target: '/ids/namespace',
      taskId: '/taskId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/error',
      detailUrl: '/detailUrl',
      inputRequired: '/inputRequired',
      artifacts: '/artifacts',
    },
    statusMap: {
      submitted: 'submitted',
      working: 'working',
      'input-required': 'input-required',
      completed: 'completed',
      failed: 'failed',
      canceled: 'canceled',
      TASK_STATE_SUBMITTED: 'submitted',
      TASK_STATE_WORKING: 'working',
      TASK_STATE_INPUT_REQUIRED: 'input-required',
      TASK_STATE_AUTH_REQUIRED: 'input-required',
      TASK_STATE_COMPLETED: 'completed',
      TASK_STATE_FAILED: 'failed',
      TASK_STATE_CANCELED: 'canceled',
      TASK_STATE_REJECTED: 'failed',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
      taskIdPath: '/taskId',
    },
    allowAutoApprove: false,
    refresh: {
      maxTasksPerRun: DEFAULT_MAX_TASKS,
      maxSummaryChars: DEFAULT_SUMMARY_CHARS,
      minIntervalSeconds: DEFAULT_INTERVAL_SECONDS,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    },
    polling: {
      maxPerMinute: DEFAULT_POLL_PER_MINUTE,
    },
  };
}

function readSource(config: Config, id: string): AsyncTaskSourceConfig {
  const path = `aiChat.asyncTasks.${id}`;
  if (!SOURCE_ID.test(id)) {
    throw new InputError(
      `${path} has an id that must start with a letter and contain only lowercase letters, digits and "-"`,
    );
  }
  const presetName = config.getOptionalString('preset');
  if (
    presetName !== undefined &&
    presetName !== 'temporal' &&
    presetName !== 'a2a'
  ) {
    throw new InputError(
      `${path}.preset must be "temporal" or "a2a" when it is set, not ${JSON.stringify(
        presetName,
      )}`,
    );
  }
  let preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined;
  if (presetName === 'temporal') {
    preset = temporalAsyncTaskPreset();
  } else if (presetName === 'a2a') {
    preset = a2aAsyncTaskPreset();
  }
  const dispatchActions =
    readPatterns(config, 'dispatchActions', path) ?? preset?.dispatchActions;
  if (!dispatchActions || dispatchActions.length === 0) {
    throw new InputError(
      `${path}.dispatchActions must list at least one action`,
    );
  }
  const statusAction =
    config.getOptionalString('statusAction') ?? preset?.statusAction;
  if (!statusAction || !ACTION_ID.test(statusAction)) {
    throw new InputError(
      `${path}.statusAction must be an action id without "*"`,
    );
  }
  if (
    dispatchActions.some(pattern => matchesActionPattern(pattern, statusAction))
  ) {
    throw new InputError(
      `${path}.statusAction must not also be a dispatch action`,
    );
  }
  const envelopeKey = readPointer(
    config.getOptionalString('envelopeKey') ?? preset?.envelopeKey,
    `${path}.envelopeKey`,
    true,
  );
  const grantKey = readOptionalPointer(
    config.getOptionalString('grantKey') ?? preset?.grantKey,
    `${path}.grantKey`,
    true,
  );
  const humanIdentity = readHumanIdentity(config, path, preset, grantKey);
  const reauthPointer = readOptionalPointer(
    config.getOptionalString('reauthPointer'),
    `${path}.reauthPointer`,
    false,
  );
  const directStart = readDirectStart(config, path, dispatchActions);
  return {
    id,
    dispatchActions,
    statusAction,
    envelopeKey,
    ...(grantKey ? { grantKey } : {}),
    ...(preset?.argumentsPointer
      ? { argumentsPointer: preset.argumentsPointer }
      : {}),
    startOutput: readStartOutput(config, path, preset),
    statusInput: readStatusInput(config, path, preset),
    statusOutput: readStatusOutput(config, path, preset),
    statusMap: readStatusMap(config, path, preset),
    humanIdentity,
    allowAutoApprove:
      config.getOptionalBoolean('allowAutoApprove') ??
      preset?.allowAutoApprove ??
      false,
    ...(reauthPointer ? { reauthPointer } : {}),
    ...(directStart ? { directStart } : {}),
    refresh: readRefresh(config, path, preset),
    polling: readPolling(config, path, preset),
  };
}

/** The exact action a direct start uses, when the source offers one. */
export function directStartActionId(source: {
  dispatchActions: readonly string[];
  directStart?: { dispatchAction?: string };
}): string | undefined {
  const direct = source.directStart;
  if (!direct) return undefined;
  if (direct.dispatchAction) return direct.dispatchAction;
  return source.dispatchActions.find(action => !action.includes('*'));
}

function readDirectStart(
  config: Config,
  path: string,
  dispatchActions: readonly string[],
): DirectStartConfig | undefined {
  const block = config.getOptionalConfig('directStart');
  if (!block) return undefined;
  const title = block.getOptionalString('title')?.trim() ?? '';
  if (title.length < 1 || title.length > 200) {
    throw new InputError(
      `${path}.directStart.title must be 1 to 200 characters`,
    );
  }
  const schema = block.getOptional('inputSchema');
  if (!isPlainObject(schema) || schema.type !== 'object') {
    throw new InputError(
      `${path}.directStart.inputSchema must be a JSON schema with type object`,
    );
  }
  try {
    new Ajv({ strict: false, allErrors: false }).compile(schema);
  } catch {
    throw new InputError(
      `${path}.directStart.inputSchema is not a valid JSON schema`,
    );
  }
  const dispatchAction = block.getOptionalString('dispatchAction')?.trim();
  if (dispatchAction !== undefined) {
    if (!ACTION_ID.test(dispatchAction)) {
      throw new InputError(
        `${path}.directStart.dispatchAction must be an exact action id`,
      );
    }
    if (
      !dispatchActions.some(pattern =>
        matchesActionPattern(pattern, dispatchAction),
      )
    ) {
      throw new InputError(
        `${path}.directStart.dispatchAction must be one of dispatchActions`,
      );
    }
  } else if (!dispatchActions.some(action => !action.includes('*'))) {
    throw new InputError(
      `${path}.directStart.dispatchAction is required when every dispatch action is a pattern`,
    );
  }
  const defaults = block.getOptional('defaults');
  if (defaults !== undefined && !isPlainObject(defaults)) {
    throw new InputError(`${path}.directStart.defaults must be an object`);
  }
  return {
    title,
    inputSchema: schema,
    ...(dispatchAction ? { dispatchAction } : {}),
    ...(defaults ? { defaults } : {}),
  };
}

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPatterns(
  config: Config,
  key: string,
  path: string,
): string[] | undefined {
  const values = config.getOptionalStringArray(key);
  if (!values) return undefined;
  if (values.length === 0) {
    throw new InputError(`${path}.${key} must list at least one action`);
  }
  return values.map(value => {
    if (!ACTION_PATTERN.test(value) || value.length > 256) {
      throw new InputError(
        `${path}.${key} has ${JSON.stringify(
          value,
        )}, which must be an action id or a pattern of letters, digits, ":", "_", "-", "." and "*"`,
      );
    }
    return value;
  });
}

function readPointer(
  value: string | undefined,
  path: string,
  write: boolean,
): string {
  if (!value || !isPointer(value, write)) {
    throw new InputError(
      `${path} must be a JSON pointer such as /args/aiChat, with no code`,
    );
  }
  return value;
}

function readOptionalPointer(
  value: string | undefined,
  path: string,
  write: boolean,
): string | undefined {
  if (value === undefined) return undefined;
  return readPointer(value, path, write);
}

function isPointer(value: string, write: boolean): boolean {
  if (!POINTER.test(value)) return false;
  const segments = value.split('/').slice(1);
  return segments.every((segment, index) => {
    if (segment === '-') return write && index === segments.length - 1;
    return !/~(?:[^01]|$)/.test(segment);
  });
}

function readStartOutput(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): AsyncTaskOutputPaths {
  const block = config.getOptionalConfig('startOutput');
  const base = preset?.startOutput;
  const ids = block?.getOptionalConfig('ids');
  return {
    taskId: readPointer(
      block?.getOptionalString('taskId') ?? base?.taskId,
      `${path}.startOutput.taskId`,
      false,
    ),
    ...optionalPointer(
      'detailUrl',
      block?.getOptionalString('detailUrl') ?? base?.detailUrl,
      `${path}.startOutput.detailUrl`,
    ),
    ids: {
      ...optionalPointer(
        'workflowId',
        ids?.getOptionalString('workflowId') ?? base?.ids.workflowId,
        `${path}.startOutput.ids.workflowId`,
      ),
      ...optionalPointer(
        'runId',
        ids?.getOptionalString('runId') ?? base?.ids.runId,
        `${path}.startOutput.ids.runId`,
      ),
      ...optionalPointer(
        'namespace',
        ids?.getOptionalString('namespace') ?? base?.ids.namespace,
        `${path}.startOutput.ids.namespace`,
      ),
    },
  };
}

function optionalPointer(
  key: string,
  value: string | undefined,
  path: string,
): Record<string, string> {
  if (value === undefined) return {};
  return { [key]: readPointer(value, path, false) };
}

function readStatusInput(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): Readonly<Record<string, string>> {
  const block = config.getOptionalConfig('statusInput');
  if (!block) return preset?.statusInput ?? {};
  const input: Record<string, string> = {};
  for (const key of block.keys()) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key)) {
      throw new InputError(
        `${path}.statusInput.${key} is not a field name the status action can take`,
      );
    }
    input[key] = readPointer(
      block.getOptionalString(key),
      `${path}.statusInput.${key}`,
      false,
    );
  }
  return input;
}

function readStatusOutput(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): AsyncTaskStatusOutputPaths {
  const block = config.getOptionalConfig('statusOutput');
  const base = preset?.statusOutput ?? {};
  const keys: (keyof AsyncTaskStatusOutputPaths)[] = [
    'status',
    'summary',
    'error',
    'detailUrl',
    'awaited',
    'inputRequired',
    'continuedAsNewRunId',
    'progressCurrent',
    'progressCompleted',
    'progressTotal',
    'progressPercent',
    'artifacts',
  ];
  const output: AsyncTaskStatusOutputPaths = {};
  for (const key of keys) {
    const value = block?.getOptionalString(key) ?? base[key];
    if (value !== undefined) {
      output[key] = readPointer(value, `${path}.statusOutput.${key}`, false);
    }
  }
  return output;
}

function readStatusMap(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): Readonly<Record<string, AsyncTaskStatus>> {
  const block = config.getOptionalConfig('statusMap');
  if (!block) return preset?.statusMap ?? {};
  const map: Record<string, AsyncTaskStatus> = { ...(preset?.statusMap ?? {}) };
  for (const key of block.keys()) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(key)) {
      throw new InputError(
        `${path}.statusMap has a key that is not a status name`,
      );
    }
    const value = block.getOptionalString(key);
    if (!value || !STATUS_VALUES.has(value)) {
      throw new InputError(
        `${path}.statusMap.${key} must be one of ${ASYNC_TASK_STATUSES.join(
          ', ',
        )}`,
      );
    }
    map[key] = value as AsyncTaskStatus;
  }
  return map;
}

function readHumanIdentity(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
  grantKey: string | undefined,
): AsyncTaskSourceConfig['humanIdentity'] {
  const block = config.getOptionalConfig('humanIdentity');
  const enabled =
    block?.getOptionalBoolean('enabled') ??
    preset?.humanIdentity.enabled ??
    false;
  const ttlSeconds = boundedInt(
    block?.getOptionalNumber('ttlSeconds') ?? preset?.humanIdentity.ttlSeconds,
    `${path}.humanIdentity.ttlSeconds`,
    ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
    1,
    ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  );
  if (!enabled) {
    return {
      enabled: false,
      ttlSeconds,
      ...(preset?.humanIdentity.taskIdPath
        ? { taskIdPath: preset.humanIdentity.taskIdPath }
        : {}),
    };
  }
  const secret = block?.getOptionalString('secret');
  if (!secret || secret.length < 32) {
    throw new InputError(
      `${path}.humanIdentity.secret is required when human identity is enabled, and must be at least 32 characters`,
    );
  }
  const audience = block?.getOptionalString('audience');
  if (!audience || audience.length > 200 || /\s/.test(audience)) {
    throw new InputError(
      `${path}.humanIdentity.audience is required when human identity is enabled`,
    );
  }
  const taskIdPath = readPointer(
    block?.getOptionalString('taskIdPath') ?? preset?.humanIdentity.taskIdPath,
    `${path}.humanIdentity.taskIdPath`,
    false,
  );
  if (!grantKey) {
    throw new InputError(
      `${path}.grantKey is required when human identity is enabled`,
    );
  }
  return { enabled: true, secret, ttlSeconds, audience, taskIdPath };
}

function readRefresh(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): AsyncTaskSourceConfig['refresh'] {
  const block = config.getOptionalConfig('refresh');
  const base = preset?.refresh;
  return {
    maxTasksPerRun: boundedInt(
      block?.getOptionalNumber('maxTasksPerRun') ?? base?.maxTasksPerRun,
      `${path}.refresh.maxTasksPerRun`,
      DEFAULT_MAX_TASKS,
      1,
      20,
    ),
    maxSummaryChars: boundedInt(
      block?.getOptionalNumber('maxSummaryChars') ?? base?.maxSummaryChars,
      `${path}.refresh.maxSummaryChars`,
      DEFAULT_SUMMARY_CHARS,
      40,
      2000,
    ),
    minIntervalSeconds: boundedInt(
      block?.getOptionalNumber('minIntervalSeconds') ??
        base?.minIntervalSeconds,
      `${path}.refresh.minIntervalSeconds`,
      DEFAULT_INTERVAL_SECONDS,
      0,
      3600,
    ),
    timeoutMs: boundedInt(
      block?.getOptionalNumber('timeoutMs') ?? base?.timeoutMs,
      `${path}.refresh.timeoutMs`,
      DEFAULT_TIMEOUT_MS,
      100,
      4000,
    ),
  };
}

function readPolling(
  config: Config,
  path: string,
  preset: Omit<AsyncTaskSourceConfig, 'id'> | undefined,
): AsyncTaskSourceConfig['polling'] {
  const block = config.getOptionalConfig('polling');
  const base = preset?.polling;
  return {
    maxPerMinute: boundedInt(
      block?.getOptionalNumber('maxPerMinute') ?? base?.maxPerMinute,
      `${path}.polling.maxPerMinute`,
      DEFAULT_POLL_PER_MINUTE,
      1,
      600,
    ),
  };
}

function boundedInt(
  value: number | undefined,
  path: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const number = value ?? fallback;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new InputError(`${path} must be an integer from ${min} to ${max}`);
  }
  return number;
}

function assertNoOverlap(sources: readonly AsyncTaskSourceConfig[]): void {
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      for (const left of sources[i].dispatchActions) {
        for (const right of sources[j].dispatchActions) {
          if (patternsOverlap(left, right)) {
            throw new InputError(
              `aiChat.asyncTasks.${sources[i].id} and aiChat.asyncTasks.${sources[j].id} both dispatch ${left} and ${right}`,
            );
          }
        }
      }
    }
    for (const other of sources) {
      if (
        other.dispatchActions.some(pattern =>
          matchesActionPattern(pattern, sources[i].statusAction),
        )
      ) {
        throw new InputError(
          `aiChat.asyncTasks.${sources[i].id}.statusAction must not also be a dispatch action`,
        );
      }
    }
  }
}

function patternsOverlap(left: string, right: string): boolean {
  if (left === right) return true;
  const samples = [
    left,
    right,
    left.replaceAll('*', 'x'),
    right.replaceAll('*', 'x'),
    left.replaceAll('*', 'x:y'),
    right.replaceAll('*', 'x:y'),
  ];
  return samples.some(
    sample =>
      !sample.includes('*') &&
      matchesActionPattern(left, sample) &&
      matchesActionPattern(right, sample),
  );
}
