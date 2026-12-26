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

import type { AgentCard, SendMessageResult, Task } from '@a2a-js/sdk';
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
  RestTransportFactory,
  type Client,
} from '@a2a-js/sdk/client';
import { buildAuthHeaders, type A2ARuntimeOptions } from './config';
import { assertSafeA2AUrl, createSafeFetch, type DnsLookupFn } from './ssrf';

type CachedCard = {
  card: AgentCard;
  expiresAt: number;
};

/** Tells a task from a direct message in the answer of `SendMessage`. */
export function isTaskResult(result: SendMessageResult): result is Task {
  return 'status' in result && !('parts' in result);
}

function resolveCardFetchArgs(options: A2ARuntimeOptions): {
  baseUrl: string;
  path?: string;
} {
  if (options.agentCardPath !== undefined) {
    return { baseUrl: options.agentCardUrl, path: options.agentCardPath };
  }
  const parsed = new URL(options.agentCardUrl);
  if (parsed.pathname.endsWith('.json')) {
    return { baseUrl: options.agentCardUrl, path: '' };
  }
  return { baseUrl: options.agentCardUrl };
}

/**
 * Creates the function that gets the Agent Card of an endpoint and builds its
 * client. The endpoint and every interface of the card go through the SSRF
 * checks. Each resolver has its own card cache.
 */
export function createA2AClientResolver(deps: {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
}) {
  const cardCache = new Map<string, CachedCard>();
  const now = deps.now ?? (() => Date.now());
  const baseFetch = deps.fetchImpl ?? globalThis.fetch;

  return async function resolveCardAndClient(
    options: A2ARuntimeOptions,
  ): Promise<{
    card: AgentCard;
    client: Client;
  }> {
    const urlOptions = {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: deps.dnsLookup,
    };

    await assertSafeA2AUrl(options.agentCardUrl, urlOptions);

    const safeFetch = createSafeFetch(baseFetch, {
      ...urlOptions,
      authHeaders: buildAuthHeaders(options.auth),
    });

    const cardResolver = new DefaultAgentCardResolver({
      fetchImpl: safeFetch,
      legacyCompat: { enabled: true },
    });

    const cacheKey = `${options.agentCardUrl}|${options.agentCardPath ?? ''}`;
    const cached = cardCache.get(cacheKey);
    let card: AgentCard;

    if (cached && cached.expiresAt > now()) {
      card = cached.card;
    } else {
      const { baseUrl, path } = resolveCardFetchArgs(options);
      card = await cardResolver.resolve(baseUrl, path);

      if (!card.supportedInterfaces || card.supportedInterfaces.length === 0) {
        throw new Error(
          'A2A Agent Card does not declare any supported interface',
        );
      }

      for (const iface of card.supportedInterfaces) {
        await assertSafeA2AUrl(iface.url, urlOptions);
      }

      if (options.cardCacheTtlSeconds > 0) {
        cardCache.set(cacheKey, {
          card,
          expiresAt: now() + options.cardCacheTtlSeconds * 1000,
        });
      }
    }

    const factory = new ClientFactory({
      transports: [
        new JsonRpcTransportFactory({
          fetchImpl: safeFetch,
          legacyCompat: { enabled: true },
        }),
        new RestTransportFactory({
          fetchImpl: safeFetch,
          legacyCompat: { enabled: true },
        }),
      ],
      cardResolver,
    });

    const client = await factory.createFromAgentCard(card);
    return { card, client };
  };
}
