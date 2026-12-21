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

/**
 * The Signals channel on which the backend tells the owner of a session that
 * its activity changed. The frontend subscribes to the same channel.
 *
 * @public
 */
export const AI_CHAT_SIGNAL_CHANNEL = 'ai-chat';

/**
 * The activity names of a session on {@link AI_CHAT_SIGNAL_CHANNEL}.
 *
 * - `running`: a run is under way.
 * - `waiting_approval`: a run waits for the user.
 * - `replied`: a run completed and has an answer.
 * - `idle`: a run failed, was cancelled, or expired.
 *
 * @public
 */
export const SESSION_SIGNAL_ACTIVITIES = [
  'running',
  'waiting_approval',
  'replied',
  'idle',
] as const;

/**
 * One activity name of {@link SESSION_SIGNAL_ACTIVITIES}.
 *
 * @public
 */
export type SessionSignalActivity = (typeof SESSION_SIGNAL_ACTIVITIES)[number];

/**
 * The payload of one message on {@link AI_CHAT_SIGNAL_CHANNEL}.
 *
 * @public
 */
export type SessionActivitySignal = {
  sessionId: string;
  activity: SessionSignalActivity;
};
