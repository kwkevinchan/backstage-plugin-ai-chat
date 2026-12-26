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
import { InputError } from '@backstage/errors';
import {
  a2aAsyncTaskPreset,
  temporalAsyncTaskPreset,
} from './asyncTaskPresets';
import { readAsyncTasks } from './asyncTasks';

const SECRET = 'human-identity-test-secret-value32';

function read(asyncTasks: Record<string, unknown>) {
  return readAsyncTasks(
    mockServices.rootConfig({
      data: { aiChat: { asyncTasks: asyncTasks as never } },
    }),
  );
}

describe('readAsyncTasks', () => {
  it('is empty when the block is absent', () => {
    expect(
      readAsyncTasks(mockServices.rootConfig({ data: { aiChat: {} } })).sources,
    ).toEqual([]);
  });

  it('fills the Temporal preset and lets an explicit field replace it', () => {
    const preset = temporalAsyncTaskPreset();
    const { sources } = read({
      workflows: {
        preset: 'temporal',
        polling: { maxPerMinute: 12 },
      },
    });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      id: 'workflows',
      dispatchActions: ['temporal:start-workflow'],
      statusAction: 'temporal:get-workflow',
      envelopeKey: '/args/aiChat',
      grantKey: '/args/aiChatGrant',
      startOutput: {
        taskId: '/workflowId',
        detailUrl: '/workflowUrl',
      },
      statusInput: preset.statusInput,
      statusOutput: {
        status: '/status',
        error: '/failure/message',
        detailUrl: '/workflowUrl',
        progressCurrent: '/steps/current',
        progressCompleted: '/steps/completed',
        progressTotal: '/steps/seen',
      },
      statusMap: preset.statusMap,
      humanIdentity: { enabled: false, taskIdPath: '/workflowId' },
      polling: { maxPerMinute: 12 },
    });
    expect(sources[0].statusMap).toMatchObject({
      Running: 'working',
      Paused: 'working',
      Completed: 'completed',
      Failed: 'failed',
      TimedOut: 'failed',
      Terminated: 'failed',
      Canceled: 'canceled',
      ContinuedAsNew: 'working',
      WaitingForApproval: 'input-required',
    });
  });

  it('fills the A2A preset and lets explicit fields override it', () => {
    const preset = a2aAsyncTaskPreset();
    const { sources } = read({
      'a2a-agents': {
        preset: 'a2a',
        polling: { maxPerMinute: 20 },
      },
    });
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      id: 'a2a-agents',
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
      statusOutput: preset.statusOutput,
      statusMap: preset.statusMap,
      polling: { maxPerMinute: 20 },
    });
  });

  it('refuses an unknown preset, a status action that dispatches, overlapping sources, and a grant that is too long or unsigned', () => {
    expect(() => read({ jobs: { preset: 'other' } })).toThrow(InputError);
    expect(() =>
      read({
        jobs: {
          dispatchActions: ['demo:status'],
          statusAction: 'demo:status',
          envelopeKey: '/args/aiChat',
          startOutput: { taskId: '/workflowId' },
        },
      }),
    ).toThrow(/statusAction must not also be a dispatch action/);
    expect(() =>
      read({
        one: {
          dispatchActions: ['demo:start'],
          statusAction: 'demo:status',
          envelopeKey: '/meta',
          startOutput: { taskId: '/id' },
        },
        two: {
          dispatchActions: ['demo:*'],
          statusAction: 'other:status',
          envelopeKey: '/meta',
          startOutput: { taskId: '/id' },
        },
      }),
    ).toThrow(/both dispatch/);
    expect(() =>
      read({
        jobs: {
          preset: 'temporal',
          humanIdentity: { enabled: true, audience: 'workers' },
        },
      }),
    ).toThrow(/secret is required/);
    expect(() =>
      read({
        jobs: {
          preset: 'temporal',
          humanIdentity: {
            enabled: true,
            secret: SECRET,
            audience: 'workers',
            ttlSeconds: 301,
          },
        },
      }),
    ).toThrow(/ttlSeconds/);
    expect(() =>
      read({
        jobs: {
          dispatchActions: ['demo:start'],
          statusAction: 'demo:status',
          envelopeKey: 'args.aiChat',
          startOutput: { taskId: '/id' },
        },
      }),
    ).toThrow(/JSON pointer/);
  });

  it('accepts a human-identity grant within the cap', () => {
    const { sources } = read({
      jobs: {
        preset: 'temporal',
        humanIdentity: {
          enabled: true,
          secret: SECRET,
          audience: 'workers',
          ttlSeconds: 60,
        },
      },
    });
    expect(sources[0].humanIdentity).toEqual({
      enabled: true,
      secret: SECRET,
      ttlSeconds: 60,
      audience: 'workers',
      taskIdPath: '/workflowId',
    });
  });
});

describe('temporalAsyncTaskPreset', () => {
  it('treats args as the argument list and maps Paused to working', () => {
    const preset = temporalAsyncTaskPreset();
    expect(preset.argumentsPointer).toBe('/args');
    expect(preset.envelopeKey.startsWith('/args/')).toBe(true);
    expect(preset.statusMap.Paused).toBe('working');
  });
});
