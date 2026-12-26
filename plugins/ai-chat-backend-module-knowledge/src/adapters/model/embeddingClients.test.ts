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

import type { AiChatModelsHandle } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  DeferredBackendEmbeddingClient,
  OpenAiCompatibleEmbeddingClient,
} from './embeddingClients';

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

  it('supports OAuth 2.0 client_credentials auth and rejects combining apiKey and auth', async () => {
    expect(
      () =>
        new OpenAiCompatibleEmbeddingClient({
          baseUrl: 'https://embeddings.example.com/v1',
          model: 'text-embedding-3-small',
          dimensions: 3,
          apiKey: 'static-key',
          auth: {
            type: 'oauth2-client-credentials',
            tokenUrl: 'https://auth.example.com/oauth/token',
            clientId: 'cid',
            clientSecret: 'csec',
          },
        }),
    ).toThrow(/both apiKey and auth/);

    const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://auth.example.com/oauth/token') {
        return new Response(
          JSON.stringify({
            access_token: 'oauth-embed-token',
            expires_in: 300,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer oauth-embed-token');
      return new Response(
        JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const client = new OpenAiCompatibleEmbeddingClient({
      baseUrl: 'https://embeddings.example.com/v1',
      model: 'text-embedding-3-small',
      dimensions: 3,
      auth: {
        type: 'oauth2-client-credentials',
        tokenUrl: 'https://auth.example.com/oauth/token',
        clientId: 'cid',
        clientSecret: 'csec',
      },
      fetchImpl: fetchMock,
    });

    await expect(client.embed(['hello'])).resolves.toEqual([[0.1, 0.2, 0.3]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('DeferredBackendEmbeddingClient', () => {
  it('delegates to ai-chat-backend managed embedding handle and handles empty/missing clients', async () => {
    const embedMock = jest.fn(async (texts: readonly string[]) =>
      texts.map(() => [1, 2, 3]),
    );
    const getEmbeddingClient = jest.fn(async (id?: string) =>
      id === 'missing'
        ? undefined
        : {
            dimensions: 3,
            embed: embedMock,
          },
    );
    const models: AiChatModelsHandle = {
      generateText: jest.fn(),
      getEmbeddingClient,
    };

    const defaultClient = new DeferredBackendEmbeddingClient({
      dimensions: 3,
      models,
    });
    expect(await defaultClient.embed([])).toEqual([]);
    expect(getEmbeddingClient).not.toHaveBeenCalled();

    expect(await defaultClient.embed(['hello'])).toEqual([[1, 2, 3]]);
    expect(getEmbeddingClient).toHaveBeenCalledWith(undefined);
    expect(embedMock).toHaveBeenCalledWith(['hello']);

    const namedClient = new DeferredBackendEmbeddingClient({
      dimensions: 3,
      models,
      embeddingId: 'custom-embed',
    });
    expect(await namedClient.embed(['world'])).toEqual([[1, 2, 3]]);
    expect(getEmbeddingClient).toHaveBeenCalledWith('custom-embed');

    const missingClient = new DeferredBackendEmbeddingClient({
      dimensions: 3,
      models,
      embeddingId: 'missing',
    });
    await expect(missingClient.embed(['fail'])).rejects.toThrow(
      /Managed embedding client "missing" is not configured/,
    );
  });
});
