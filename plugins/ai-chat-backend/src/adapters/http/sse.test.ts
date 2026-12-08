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

import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import type { HostEvent } from '../../application';
import type { Logger } from '../../application/ports';
import { sendUiMessageStream } from './sse';
import type { UiMessageStreamPresenter } from './presenters/uiMessageStream';

const logger = { error: jest.fn() } as unknown as Logger;

/** The part of a response that the stream uses, for a client that is gone. */
function fakeResponse(options: { destroyed: boolean }) {
  const res = Object.assign(new EventEmitter(), {
    destroyed: options.destroyed,
    writableEnded: false,
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn(),
    flushHeaders: jest.fn(),
    write: jest.fn(),
    end: jest.fn(function (this: { writableEnded: boolean }) {
      this.writableEnded = true;
    }),
  });
  return res;
}

function events() {
  const returned = jest.fn();
  let release: () => void = () => {};
  const iterator: AsyncIterator<HostEvent> = {
    next: () =>
      new Promise(resolve => {
        release = () => resolve({ done: true, value: undefined });
      }),
    return: async () => {
      returned();
      release();
      return { done: true, value: undefined };
    },
  };
  return { returned, source: { [Symbol.asyncIterator]: () => iterator } };
}

const presenter = {
  present: () => [],
  close: () => [],
} as unknown as UiMessageStreamPresenter;

describe('sendUiMessageStream', () => {
  it('releases the source of the events when the client left before the stream began', async () => {
    const res = fakeResponse({ destroyed: true });
    const { returned, source } = events();
    await sendUiMessageStream(
      res as unknown as Response,
      { events: source, presenter },
      logger,
    );
    expect(returned).toHaveBeenCalledTimes(1);
    expect(res.write).not.toHaveBeenCalled();
    expect(res.end).toHaveBeenCalled();
  });

  it('releases the source of the events when the client leaves during the stream', async () => {
    const res = fakeResponse({ destroyed: false });
    const { returned, source } = events();
    const done = sendUiMessageStream(
      res as unknown as Response,
      { events: source, presenter },
      logger,
    );
    // The loop waits for the next event; the client closes the connection.
    await Promise.resolve();
    res.destroyed = true;
    res.emit('close');
    expect(returned).toHaveBeenCalledTimes(1);
    // A second `close` does not release the source again.
    res.emit('close');
    expect(returned).toHaveBeenCalledTimes(1);
    await done;
  });
});
