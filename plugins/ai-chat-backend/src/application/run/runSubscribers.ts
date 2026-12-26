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

import { EventChannel } from './EventChannel';
import type { HostEvent } from './hostEvents';

/** Who reads the events of one run, and what a client that joins must be told first. */
export class RunSubscribers {
  private readonly channels = new Set<EventChannel<HostEvent>>();
  /** The agent text that is open, so a client that joins can be given it. */
  private draft?: { draftId: string; text: string };
  private hasEnded = false;

  /** `emittedSeq`: highest item `seq` published as `item.completed` in this loop (or before resume). */
  constructor(private emittedSeq: number) {}

  /** Whether `run.ended` went to the subscribers: a new subscriber would not get it. */
  get ended(): boolean {
    return this.hasEnded;
  }

  /** A new subscriber; it gets the events from now on. */
  add(): EventChannel<HostEvent> {
    const channel: EventChannel<HostEvent> = new EventChannel(() =>
      this.channels.delete(channel),
    );
    this.channels.add(channel);
    return channel;
  }

  publish(event: HostEvent): void {
    if (event.type === 'run.ended') this.hasEnded = true;
    if (event.type === 'item.completed') {
      this.emittedSeq = Math.max(this.emittedSeq, event.item.seq);
    }
    this.noteDraft(event);
    for (const channel of this.channels) channel.push(event);
  }

  end(): void {
    for (const channel of this.channels) channel.end();
    this.channels.clear();
  }

  /** The open agent text, or `undefined` when none is open or the run ended. */
  openDraft():
    | { draftId: string; text: string; emittedSeq: number }
    | undefined {
    if (this.hasEnded || !this.draft) return undefined;
    return {
      draftId: this.draft.draftId,
      text: this.draft.text,
      emittedSeq: this.emittedSeq,
    };
  }

  private noteDraft(event: HostEvent): void {
    if (event.type === 'item.started' && event.kind === 'agent_message') {
      this.draft = { draftId: event.draftId, text: '' };
      return;
    }
    if (event.type === 'item.delta' && this.draft?.draftId === event.draftId) {
      this.draft = {
        draftId: event.draftId,
        text: this.draft.text + event.text,
      };
      return;
    }
    if (
      event.type === 'item.completed' &&
      this.draft &&
      event.draftId === this.draft.draftId
    ) {
      this.draft = undefined;
    }
  }
}
