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

import type { StreamResponse } from '@a2a-js/sdk';
import {
  createA2AStreamState,
  mapStreamChunk,
  MAX_BINARY_ARTIFACT_BYTES,
} from './a2aEvents';

function png(size: number, filename = '') {
  return {
    content: { $case: 'raw', value: Buffer.alloc(size, 1) },
    mediaType: 'image/png',
    filename,
    metadata: undefined,
  };
}

/** The artifact events of one artifact that arrives in these updates. */
function artifactsOf(...updates: ReturnType<typeof png>[][]) {
  const state = createA2AStreamState();
  return updates
    .flatMap((parts, index) =>
      mapStreamChunk(
        {
          payload: {
            $case: 'artifactUpdate',
            value: {
              taskId: 't',
              contextId: 'c',
              artifact: { artifactId: 'a-1', name: 'out', parts },
              append: index > 0,
              lastChunk: index === updates.length - 1,
            },
          },
        } as unknown as StreamResponse,
        state,
      ),
    )
    .filter(event => event.type === 'artifact');
}

describe('binary artifacts', () => {
  const chunk = 2 * 1024 * 1024;

  it('keeps a file over the text cap and within 5 MB, whole or in chunks', () => {
    const size = 300 * 1024;
    for (const events of [
      artifactsOf([png(size)]),
      artifactsOf([png(size / 2)], [png(size / 2)]),
    ]) {
      expect(events).toHaveLength(1);
      expect((events[0] as { bytes: Uint8Array }).bytes).toHaveLength(size);
    }
  });

  it.each([
    ['one part', [[png(3 * chunk, 'big.png')]]],
    [
      'chunks',
      [[png(chunk, 'big.png')], [png(chunk)], [png(chunk, 'big.png')]],
    ],
  ])('summarizes a file over 5 MB in %s, without bytes', (_, updates) => {
    expect(artifactsOf(...updates)).toEqual([
      {
        type: 'artifact',
        name: 'out',
        mimeType: 'image/png',
        data: {
          omitted: true,
          reason: 'exceeds_size_limit',
          maxBytes: MAX_BINARY_ARTIFACT_BYTES,
          bytes: 3 * chunk,
          mediaType: 'image/png',
          filename: 'big.png',
        },
      },
    ]);
  });

  it('does not join two files of one artifact', () => {
    for (const events of [
      artifactsOf([png(10), png(20)]),
      artifactsOf([png(10, 'a.png')], [png(20, 'b.png')]),
    ]) {
      expect(
        events.map(e => (e as { bytes: Uint8Array }).bytes.byteLength),
      ).toEqual([10, 20]);
    }
  });
});
