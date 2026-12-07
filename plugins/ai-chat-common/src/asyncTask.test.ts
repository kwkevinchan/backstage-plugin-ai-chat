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

import {
  ASYNC_TASK_KIND,
  isAsyncTaskSnapshot,
  isHttpUrl,
  isTerminalAsyncTaskStatus,
  publicAsyncTask,
  type AsyncTaskSnapshot,
} from './asyncTask';

function snapshot(
  overrides: Partial<AsyncTaskSnapshot> = {},
): AsyncTaskSnapshot {
  return {
    version: 1,
    kind: ASYNC_TASK_KIND,
    sourceId: 'investigations',
    sessionId: 'session-1',
    taskId: 'wf-1',
    status: 'working',
    ...overrides,
  };
}

describe('async task snapshot', () => {
  it('accepts a version 1 snapshot and rejects a lookalike', () => {
    expect(isAsyncTaskSnapshot(snapshot())).toBe(true);
    expect(isAsyncTaskSnapshot({ ...snapshot(), version: 2 })).toBe(false);
    expect(isAsyncTaskSnapshot({ ...snapshot(), kind: 'other' })).toBe(false);
    expect(isAsyncTaskSnapshot({ ...snapshot(), status: 'Running' })).toBe(
      false,
    );
    expect(isAsyncTaskSnapshot(null)).toBe(false);
  });

  it('treats completed, failed and canceled as terminal', () => {
    expect(isTerminalAsyncTaskStatus('completed')).toBe(true);
    expect(isTerminalAsyncTaskStatus('failed')).toBe(true);
    expect(isTerminalAsyncTaskStatus('canceled')).toBe(true);
    expect(isTerminalAsyncTaskStatus('working')).toBe(false);
    expect(isTerminalAsyncTaskStatus('input-required')).toBe(false);
  });

  it('keeps only http and https links', () => {
    expect(isHttpUrl('https://temporal.example/wf/1')).toBe(true);
    expect(isHttpUrl('http://temporal.example/wf/1')).toBe(true);
    // eslint-disable-next-line no-script-url -- a link that is refused
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('mailto:a@example.com')).toBe(false);
    expect(isHttpUrl('/relative')).toBe(false);
  });

  it('drops unsafe links, stack frames and unknown fields', () => {
    const shown = publicAsyncTask(
      snapshot({
        status: 'failed',
        summary: '<img src=x onerror=alert(1)>',
        // eslint-disable-next-line no-script-url -- a link that is refused
        detailUrl: 'javascript:alert(1)',
        error: 'The workflow failed\n    at run (workflow.js:10:1)',
        artifacts: [
          {
            name: 'report',
            url: 'https://example.com/report',
            description: 'The report',
          },
          {
            name: 'bad',
            // eslint-disable-next-line no-script-url -- a link that is refused
            url: 'javascript:alert(1)',
          },
        ],
        ...({ leaked: 'secret' } as object),
      }),
    );
    expect(shown.summary).toBe('<img src=x onerror=alert(1)>');
    expect(shown.detailUrl).toBeUndefined();
    expect(shown.error).toBe('The workflow failed');
    expect(shown.artifacts).toEqual([
      {
        name: 'report',
        url: 'https://example.com/report',
        description: 'The report',
      },
      { name: 'bad' },
    ]);
    expect(shown).not.toHaveProperty('leaked');
  });
});
