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

import type { ModelChunk, ModelInput } from '@kwkevinchan/ai-chat-harness';
import { IMAGES } from '../../__testUtils__/images';
import { sseBody, startLlmServer, type LlmServer } from '../../__testUtils__';
import { AiSdkModelClient } from './AiSdkModelClient';
import { openaiCompatibleFactory } from './openaiCompatible';

const signal = new AbortController().signal;

async function collect(stream: AsyncIterable<ModelChunk>) {
  const out: ModelChunk[] = [];
  for await (const part of stream) out.push(part);
  return out;
}

const withImages = (...ids: string[]): ModelInput => ({
  system: 'sys',
  tools: [],
  messages: [
    {
      role: 'user',
      content: 'what is this?',
      images: ids.map(id => ({
        attachmentId: id,
        mediaType: 'image/png',
        name: `${id}.png`,
      })),
    },
  ],
});

describe('AiSdkModelClient: images (IN-05, IN-07)', () => {
  let server: LlmServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('says what the model can do', () => {
    const model = openaiCompatibleFactory({
      model: 'm',
      baseUrl: 'http://127.0.0.1:9/v1',
    });
    expect(
      new AiSdkModelClient(model, {
        images: true,
        timeoutMs: 1000,
        reportUsage: true,
      }).capabilities,
    ).toEqual({ parallelToolCalls: false, images: true, reasoning: false });
    expect(
      new AiSdkModelClient(model, {
        images: false,
        timeoutMs: 1000,
        reportUsage: true,
      }).capabilities.images,
    ).toBe(false);
  });

  it('sends a message with images as image parts, using readImage', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([{ choices: [{ index: 0, delta: { content: 'ok' } }] }]),
    }));
    const files: Record<string, { mediaType: string; bytes: Uint8Array }> = {
      a: { mediaType: 'image/png', bytes: new Uint8Array(IMAGES['image/png']) },
      b: {
        mediaType: 'image/jpeg',
        bytes: new Uint8Array(IMAGES['image/jpeg']),
      },
    };
    const client = new AiSdkModelClient(
      openaiCompatibleFactory({
        model: 'test-model',
        baseUrl: server.url,
        reportUsage: false,
      }),
      { images: true, timeoutMs: 2000, reportUsage: false },
    );
    await collect(
      client.stream(withImages('a', 'b'), {
        signal,
        sessionId: 'session-1',
        readImage: async image => files[image.attachmentId],
      }),
    );
    const user = server.requests[0].body.messages.find(
      (m: { role: string }) => m.role === 'user',
    );
    const content = user.content as Array<{
      type: string;
      text?: string;
      image_url?: { url: string };
    }>;
    expect(content[0]).toEqual({ type: 'text', text: 'what is this?' });
    expect(content[1].type).toMatch(/image/);
    expect(JSON.stringify(user)).toContain('base64');
  });

  it('says when an image is not available and still sends the others', async () => {
    server = await startLlmServer(() => ({
      body: sseBody([{ choices: [{ index: 0, delta: { content: 'ok' } }] }]),
    }));
    const client = new AiSdkModelClient(
      openaiCompatibleFactory({
        model: 'test-model',
        baseUrl: server.url,
        reportUsage: false,
      }),
      { images: true, timeoutMs: 2000, reportUsage: false },
    );
    await collect(
      client.stream(withImages('missing', 'a'), {
        signal,
        sessionId: 'session-1',
        readImage: async image =>
          image.attachmentId === 'a'
            ? {
                mediaType: 'image/png',
                bytes: new Uint8Array(IMAGES['image/png']),
              }
            : undefined,
      }),
    );
    const raw = JSON.stringify(server.requests[0].body);
    expect(raw).toContain('not available');
    expect(raw).toContain('missing.png');
  });
});
