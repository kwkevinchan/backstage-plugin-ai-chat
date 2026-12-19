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
  AI_CHAT_SIGNAL_CHANNEL,
  ASYNC_TASK_TERMINAL_STATUSES,
  parseAsyncTaskSignal,
  SESSION_SIGNAL_ACTIVITIES,
  type SessionActivitySignal,
} from './signals';

describe('signals', () => {
  it('exposes the channel and known activity / terminal task statuses', () => {
    expect(AI_CHAT_SIGNAL_CHANNEL).toBe('ai-chat');
    expect([...SESSION_SIGNAL_ACTIVITIES]).toEqual([
      'running',
      'waiting_approval',
      'replied',
      'idle',
    ]);
    expect([...ASYNC_TASK_TERMINAL_STATUSES]).toEqual([
      'completed',
      'failed',
      'canceled',
    ]);
  });

  it('types a SessionActivitySignal payload with the session and one of the names', () => {
    const signal: SessionActivitySignal = {
      sessionId: 's1',
      activity: 'replied',
    };
    expect(SESSION_SIGNAL_ACTIVITIES).toContain(signal.activity);
  });

  it('parses valid terminal async-task signals and strips unexpected fields', () => {
    for (const status of ['completed', 'failed', 'canceled'] as const) {
      expect(
        parseAsyncTaskSignal({
          sessionId: 's-1',
          taskId: 'wf-1',
          status,
          extra: 'ignored',
        }),
      ).toEqual({ sessionId: 's-1', taskId: 'wf-1', status });
    }
  });

  it('rejects session activity signals, non-terminal statuses, and malformed payloads', () => {
    expect(parseAsyncTaskSignal(null)).toBeUndefined();
    expect(parseAsyncTaskSignal(undefined)).toBeUndefined();
    expect(parseAsyncTaskSignal('completed')).toBeUndefined();
    expect(parseAsyncTaskSignal({})).toBeUndefined();
    expect(
      parseAsyncTaskSignal({ sessionId: 's-1', activity: 'replied' }),
    ).toBeUndefined();
    expect(
      parseAsyncTaskSignal({
        sessionId: 's-1',
        taskId: 'wf-1',
        status: 'completed',
        activity: 'replied',
      }),
    ).toBeUndefined();
    expect(
      parseAsyncTaskSignal({
        sessionId: '',
        taskId: 'wf-1',
        status: 'completed',
      }),
    ).toBeUndefined();
    expect(
      parseAsyncTaskSignal({
        sessionId: 's-1',
        taskId: '',
        status: 'completed',
      }),
    ).toBeUndefined();
    for (const nonTerminal of [
      'submitted',
      'working',
      'input-required',
      'unknown',
    ]) {
      expect(
        parseAsyncTaskSignal({
          sessionId: 's-1',
          taskId: 'wf-1',
          status: nonTerminal,
        }),
      ).toBeUndefined();
    }
  });
});
