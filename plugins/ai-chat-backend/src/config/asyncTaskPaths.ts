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
import {
  ASYNC_TASK_STATUSES,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  AsyncTaskOutputPaths,
  AsyncTaskPreset,
  AsyncTaskStatusOutputPaths,
} from './asyncTaskSource';

const POINTER = /^\/(?:[A-Za-z0-9_.~-]+)(?:\/[A-Za-z0-9_.~-]+)*$/;
const STATUS_VALUES: ReadonlySet<string> = new Set(ASYNC_TASK_STATUSES);
/** A field of the status action, or a status that it returns. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** A JSON pointer. `write` also allows `-` at the end, which appends. */
export function readPointer(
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

export function readOptionalPointer(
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

export function readStartOutput(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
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

export function readStatusInput(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
): Readonly<Record<string, string>> {
  const block = config.getOptionalConfig('statusInput');
  if (!block) return preset?.statusInput ?? {};
  const input: Record<string, string> = {};
  for (const key of block.keys()) {
    if (!FIELD_NAME.test(key)) {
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

export function readStatusOutput(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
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

export function readStatusMap(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
): Readonly<Record<string, AsyncTaskStatus>> {
  const block = config.getOptionalConfig('statusMap');
  if (!block) return preset?.statusMap ?? {};
  const map: Record<string, AsyncTaskStatus> = { ...(preset?.statusMap ?? {}) };
  for (const key of block.keys()) {
    if (!FIELD_NAME.test(key)) {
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
