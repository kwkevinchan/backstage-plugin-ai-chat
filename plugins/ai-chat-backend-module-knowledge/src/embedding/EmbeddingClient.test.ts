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

import { OpenAiCompatibleEmbeddingClient } from './EmbeddingClient';

describe('OpenAiCompatibleEmbeddingClient', () => {
  it('batches requests, attaches bearer token, and sorts vectors by response index', async () => {
    const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as {
        model: string;
        input: string[];
        dimensions: number;
      };
      // Return reversed indices to verify client re-orders by index.
      const data = payload.input
        .map((text, idx) => ({
          index: idx,
          embedding: [text.length, idx, 1],
        }))
        .reverse();
      return {
        ok: true,
        status: 200,
        json: async () => ({ data }),
      };
    }) as unknown as typeof fetch;

    const client = new OpenAiCompatibleEmbeddingClient({
      baseUrl: 'https://embeddings.example.com/v1/',
      model: 'text-embedding-3-small',
      dimensions: 3,
      apiKey: 'secret-key',
      batchSize: 2,
      fetchImpl: fetchMock,
    });

    const vectors = await client.embed(['a', 'bb', 'ccc']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://embeddings.example.com/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer secret-key',
        }),
      }),
    );
    const payload1 = JSON.parse(
      String((fetchMock as jest.Mock).mock.calls[0][1].body),
    );
    expect(payload1).not.toHaveProperty('dimensions');
    expect(vectors).toEqual([
      [1, 0, 1],
      [2, 1, 1],
      [3, 0, 1],
    ]);

    const withDimClient = new OpenAiCompatibleEmbeddingClient({
      baseUrl: 'https://embeddings.example.com/v1',
      model: 'text-embedding-3-small',
      dimensions: 3,
      sendDimensions: true,
      fetchImpl: fetchMock,
    });
    await withDimClient.embed(['x']);
    const payload3 = JSON.parse(
      String((fetchMock as jest.Mock).mock.calls[2][1].body),
    );
    expect(payload3.dimensions).toBe(3);
  });

  it('throws on HTTP error or vector dimension mismatch', async () => {
    const failFetch = jest.fn(async () => ({
      ok: false,
      status: 503,
    })) as unknown as typeof fetch;

    const client1 = new OpenAiCompatibleEmbeddingClient({
      baseUrl: 'https://embeddings.example.com/v1',
      model: 'text-embedding-3-small',
      dimensions: 3,
      fetchImpl: failFetch,
    });
    await expect(client1.embed(['hello'])).rejects.toThrow(/HTTP 503/);

    const mismatchFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ index: 0, embedding: [1, 2] }] }),
    })) as unknown as typeof fetch;

    const client2 = new OpenAiCompatibleEmbeddingClient({
      baseUrl: 'https://embeddings.example.com/v1',
      model: 'text-embedding-3-small',
      dimensions: 3,
      fetchImpl: mismatchFetch,
    });
    await expect(client2.embed(['hello'])).rejects.toThrow(
      /dimension mismatch/i,
    );
  });
});
