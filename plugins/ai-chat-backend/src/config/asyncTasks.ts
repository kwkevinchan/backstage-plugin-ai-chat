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
import Ajv from 'ajv';
import { ASYNC_TASK_GRANT_MAX_TTL_SECONDS } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { matchesActionPattern } from '../domain/toolset';
import {
  readOptionalPointer,
  readPointer,
  readStartOutput,
  readStatusInput,
  readStatusMap,
  readStatusOutput,
} from './asyncTaskPaths';
import {
  a2aAsyncTaskPreset,
  DEFAULT_POLLING,
  DEFAULT_REFRESH,
  temporalAsyncTaskPreset,
} from './asyncTaskPresets';
import type {
  AsyncTaskPreset,
  AsyncTasksConfig,
  AsyncTaskSourceConfig,
  DirectStartConfig,
} from './asyncTaskSource';
import { boundedInt, isPlainObject } from './readers';

const SOURCE_ID = /^[a-z][a-z0-9-]{0,63}$/;
const ACTION_ID = /^[A-Za-z0-9_.:-]+$/;
const ACTION_PATTERN = /^[A-Za-z0-9_.:*-]+$/;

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
  let preset: AsyncTaskPreset | undefined;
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

function readHumanIdentity(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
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
  preset: AsyncTaskPreset | undefined,
): AsyncTaskSourceConfig['refresh'] {
  const block = config.getOptionalConfig('refresh');
  const base = preset?.refresh ?? DEFAULT_REFRESH;
  const read = (key: keyof typeof base, min: number, max: number) =>
    boundedInt(
      block?.getOptionalNumber(key),
      `${path}.refresh.${key}`,
      base[key],
      min,
      max,
    );
  return {
    maxTasksPerRun: read('maxTasksPerRun', 1, 20),
    maxSummaryChars: read('maxSummaryChars', 40, 2000),
    minIntervalSeconds: read('minIntervalSeconds', 0, 3600),
    timeoutMs: read('timeoutMs', 100, 4000),
  };
}

function readPolling(
  config: Config,
  path: string,
  preset: AsyncTaskPreset | undefined,
): AsyncTaskSourceConfig['polling'] {
  const block = config.getOptionalConfig('polling');
  const base = preset?.polling ?? DEFAULT_POLLING;
  return {
    maxPerMinute: boundedInt(
      block?.getOptionalNumber('maxPerMinute'),
      `${path}.polling.maxPerMinute`,
      base.maxPerMinute,
      1,
      600,
    ),
  };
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
