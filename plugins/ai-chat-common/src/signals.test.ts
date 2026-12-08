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
  SESSION_SIGNAL_ACTIVITIES,
  type SessionActivitySignal,
} from './signals';

describe('the Signals channel of the chat', () => {
  it('has the channel and the activity names that both sides use', () => {
    expect(AI_CHAT_SIGNAL_CHANNEL).toBe('ai-chat');
    expect([...SESSION_SIGNAL_ACTIVITIES]).toEqual([
      'running',
      'waiting_approval',
      'replied',
      'idle',
    ]);
  });

  it('types a payload with the session and one of the names', () => {
    const signal: SessionActivitySignal = {
      sessionId: 's1',
      activity: 'replied',
    };
    expect(SESSION_SIGNAL_ACTIVITIES).toContain(signal.activity);
  });
});
