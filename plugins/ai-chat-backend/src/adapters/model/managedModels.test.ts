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

import { ConfigReader } from '@backstage/config';
import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import {
  createOAuth2ClientCredentialsFetch,
  type AiChatEmbeddingClient,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { readAiChatConfig } from '../../config';
import { AiChatHarnessRegistry } from '../backstage/AiChatHarnessRegistry';
import { wrapEmbeddingProviderResult } from './AiSdkEmbeddingClient';
import {
  builtInEmbeddingProviders,
  openaiCompatibleEmbeddingFactory,
} from './builtInEmbeddingProviders';
import { builtInModelProviders } from './builtInProviders';
import {
  DeferredModelsHandle,
  createManagedModelsHandle,
} from './DeferredModelsHandle';

describe('managed LLM & Embedding config and providers', () => {
  it('reads auth on aiChat.llm, aiChat.models, aiChat.embedding, and aiChat.embeddings and rejects apiKey + auth conflicts', () => {
    const secret = 'oauth-secret-do-not-leak';
    const staticKey = 'sk-static-do-not-leak';
    const cfg = readAiChatConfig(
      new ConfigReader({
        aiChat: {
          llm: {
            baseUrl: 'https://llm.example.com/v1',
            model: 'gpt-4o-mini',
            auth: {
              type: 'oauth2-client-credentials',
              tokenUrl: 'https://idp.example.com/oauth2/token',
              clientId: 'chat-client',
              clientSecret: secret,
              scope: 'llm.invoke',
              refreshSkewSeconds: 45,
            },
          },
          models: {
            fast: {
              provider: 'openai',
              model: 'gpt-4o-mini',
              auth: {
                type: 'oauth2-client-credentials',
                tokenUrl: 'https://idp.example.com/oauth2/token',
                clientId: 'fast-client',
                clientSecret: secret,
              },
            },
          },
          embedding: {
            baseUrl: 'https://embed.example.com/v1',
            model: 'text-embedding-3-small',
            dimensions: 1536,
            sendDimensions: true,
            auth: {
              type: 'oauth2-client-credentials',
              tokenUrl: 'https://idp.example.com/oauth2/token',
              clientId: 'embed-client',
              clientSecret: secret,
              audience: 'https://embed.example.com',
            },
          },
          embeddings: {
            azureEmbed: {
              provider: 'azure',
              baseUrl: 'https://res.openai.azure.com/openai',
              model: 'embed-deploy',
              dimensions: 768,
              apiKey: staticKey,
            },
          },
        },
      }),
    );

    expect(cfg.llm.auth).toMatchObject({
      type: 'oauth2-client-credentials',
      tokenUrl: 'https://idp.example.com/oauth2/token',
      clientId: 'chat-client',
      refreshSkewSeconds: 45,
    });
    expect(cfg.models.get('fast')?.auth?.clientId).toBe('fast-client');
    expect(cfg.embedding).toMatchObject({
      provider: 'openai-compatible',
      baseUrl: 'https://embed.example.com/v1',
      model: 'text-embedding-3-small',
      dimensions: 1536,
      sendDimensions: true,
    });
    expect(cfg.embedding?.auth?.audience).toBe('https://embed.example.com');
    expect(cfg.embeddings.get('azureEmbed')).toMatchObject({
      provider: 'azure',
      dimensions: 768,
    });

    // Conflict on llm: must fail without leaking secrets.
    let err: unknown;
    try {
      readAiChatConfig(
        new ConfigReader({
          aiChat: {
            llm: {
              baseUrl: 'https://llm.example.com/v1',
              model: 'm',
              apiKey: staticKey,
              auth: {
                type: 'oauth2-client-credentials',
                tokenUrl: 'https://idp.example.com/token',
                clientId: 'cid',
                clientSecret: secret,
              },
            },
          },
        }),
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/cannot set both apiKey and auth/);
    expect(String(err)).not.toContain(staticKey);
    expect(String(err)).not.toContain(secret);

    // Conflict on embedding: must fail without leaking secrets.
    expect(() =>
      readAiChatConfig(
        new ConfigReader({
          aiChat: {
            llm: { baseUrl: 'https://llm.example.com/v1', model: 'm' },
            embedding: {
              baseUrl: 'https://embed.example.com/v1',
              model: 'e',
              dimensions: 3,
              apiKey: staticKey,
              auth: {
                type: 'oauth2-client-credentials',
                tokenUrl: 'https://idp.example.com/token',
                clientId: 'cid',
                clientSecret: secret,
              },
            },
          },
        }),
      ),
    ).toThrow(/cannot set both apiKey and auth/);
  });

  it('embeds via built-in openai-compatible provider with OAuth2 fetch and supports custom embedding clients', async () => {
    let tokenCalls = 0;
    const seenAuth: Array<string | null> = [];
    const customHeaders: Array<string | null> = [];

    const baseFetch = (async (url: string | URL, init?: RequestInit) => {
      if (String(url) === 'https://idp.example.com/token') {
        tokenCalls += 1;
        return new Response(
          JSON.stringify({
            access_token: `emb-tok-${tokenCalls}`,
            expires_in: 300,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const headers = new Headers(init?.headers);
      seenAuth.push(headers.get('authorization'));
      customHeaders.push(headers.get('x-custom-sig'));
      return new Response(
        JSON.stringify({
          data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }],
          usage: { prompt_tokens: 2, total_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    // Simulate custom fetch injecting an extra transport header (e.g. SigV4 / gateway header).
    const wrappedBaseFetch = ((
      input: Parameters<typeof fetch>[0],
      init?: RequestInit,
    ) => {
      const headers = new Headers(init?.headers);
      headers.set('x-custom-sig', 'signed');
      return baseFetch(input, { ...init, headers });
    }) as typeof fetch;

    const oauthFetch = createOAuth2ClientCredentialsFetch(
      {
        type: 'oauth2-client-credentials',
        tokenUrl: 'https://idp.example.com/token',
        clientId: 'cid',
        clientSecret: 'csec',
      },
      { fetchImpl: wrappedBaseFetch },
    );

    expect([...builtInEmbeddingProviders().keys()]).toEqual([
      'openai-compatible',
      'openai',
      'azure',
      'google',
    ]);

    const settings = {
      model: 'text-embedding-3-small',
      dimensions: 3,
      sendDimensions: false,
      baseUrl: 'https://embed.example.com/v1',
      fetch: oauthFetch,
    };
    const sdkModel = openaiCompatibleEmbeddingFactory(settings);
    const client = wrapEmbeddingProviderResult(
      sdkModel,
      settings,
      'openai-compatible',
    );
    const vectors = await client.embed(['hello']);
    expect(vectors).toEqual([[0.1, 0.2, 0.3]]);
    expect(tokenCalls).toBe(1);
    expect(seenAuth).toEqual(['Bearer emb-tok-1']);
    expect(customHeaders).toEqual(['signed']);

    // Custom direct AiChatEmbeddingClient returned by addEmbeddingProvider.
    const customClient: AiChatEmbeddingClient = {
      dimensions: 2,
      embed: async texts => texts.map(() => [0.5, 0.5]),
    };
    const wrappedCustom = wrapEmbeddingProviderResult(
      customClient,
      { model: 'custom-embed', dimensions: 2 },
      'bedrock-titan',
    );
    expect(await wrappedCustom.embed(['a', 'b'])).toEqual([
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
  });

  it('validates addEmbeddingProvider and setModelFetch registrations and defers lazy handle calls until connected', async () => {
    const registry = new AiChatHarnessRegistry();
    registry.addEmbeddingProvider('bedrock-titan', () => ({
      dimensions: 2,
      embed: async () => [[1, 0]],
    }));
    expect(() => registry.addEmbeddingProvider('openai', () => ({}))).toThrow(
      /built-in provider/,
    );
    expect(() =>
      registry.addEmbeddingProvider('bedrock-titan', () => ({})),
    ).toThrow(/already registered/);

    const customFetch = jest.fn() as unknown as typeof fetch;
    registry.setModelFetch(customFetch);
    expect(registry.modelFetch()).toBe(customFetch);
    expect(() => registry.setModelFetch(customFetch)).toThrow(
      /already registered/,
    );

    // DeferredModelsHandle queues calls made before connect().
    const deferred = new DeferredModelsHandle();
    const pendingText = deferred.generateText({
      modelId: 'custom',
      system: 'sys',
      prompt: 'hi',
    });
    const pendingEmbed = deferred.getEmbeddingClient('default');

    const fakeModel: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream(input) {
        yield { type: 'text', text: `echo:${input.system}:` };
        yield { type: 'text', text: String(input.messages[0]?.content ?? '') };
      },
    };
    const fakeEmbed: AiChatEmbeddingClient = {
      dimensions: 2,
      embed: async () => [[0.25, 0.75]],
    };

    deferred.connect(
      createManagedModelsHandle({
        models: new Map([['custom', fakeModel]]),
        embeddings: new Map([['default', fakeEmbed]]),
      }),
    );

    expect(await pendingText).toEqual({ text: 'echo:sys:hi' });
    const resolvedEmbed = await pendingEmbed;
    expect(resolvedEmbed?.dimensions).toBe(2);
    expect(await resolvedEmbed?.embed(['q'])).toEqual([[0.25, 0.75]]);
  });

  it('strips SDK API key headers and attaches Bearer token across all built-in LLM and embedding providers', async () => {
    const authConfig = {
      type: 'oauth2-client-credentials' as const,
      tokenUrl: 'https://idp.example.com/oauth/token',
      clientId: 'cid',
      clientSecret: 'csec',
    };

    const runProviderProbe = async (
      invoke: (oauthFetch: typeof fetch) => Promise<void>,
    ) => {
      const captured: Array<{
        authorization: string | null;
        apiKey: string | null;
        xApiKey: string | null;
        xGoogApiKey: string | null;
      }> = [];
      const baseFetch = (async (input: string | URL, init?: RequestInit) => {
        if (String(input) === authConfig.tokenUrl) {
          return new Response(
            JSON.stringify({ access_token: 'oauth-tok', expires_in: 300 }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        const headers = new Headers(init?.headers);
        captured.push({
          authorization: headers.get('authorization'),
          apiKey: headers.get('api-key'),
          xApiKey: headers.get('x-api-key'),
          xGoogApiKey: headers.get('x-goog-api-key'),
        });
        // Short-circuit after capturing outbound headers so no provider-specific
        // response payload parsing is needed.
        return new Response(JSON.stringify({ error: 'probe' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const oauthFetch = createOAuth2ClientCredentialsFetch(authConfig, {
        fetchImpl: baseFetch,
      });
      await invoke(oauthFetch).catch(() => undefined);
      expect(captured).toHaveLength(1);
      expect(captured[0]).toEqual({
        authorization: 'Bearer oauth-tok',
        apiKey: null,
        xApiKey: null,
        xGoogApiKey: null,
      });
    };

    const llmProviders = builtInModelProviders();
    for (const name of [
      'openai-compatible',
      'openai',
      'anthropic',
      'azure',
      'google',
    ]) {
      const factory = llmProviders.get(name)!;
      await runProviderProbe(async oauthFetch => {
        const model = factory({
          model: 'probe-model',
          baseUrl: 'https://provider.example.com/v1',
          auth: authConfig,
          fetch: oauthFetch,
        }) as {
          doStream: (opts: unknown) => Promise<unknown>;
        };
        await model.doStream({
          prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        });
      });
    }

    const embedProviders = builtInEmbeddingProviders();
    for (const name of ['openai-compatible', 'openai', 'azure', 'google']) {
      const factory = embedProviders.get(name)!;
      await runProviderProbe(async oauthFetch => {
        const model = factory({
          model: 'probe-embed',
          dimensions: 3,
          baseUrl: 'https://provider.example.com/v1',
          auth: authConfig,
          fetch: oauthFetch,
        }) as {
          doEmbed: (opts: unknown) => Promise<unknown>;
        };
        await model.doEmbed({ values: ['hi'] });
      });
    }
  });
});
