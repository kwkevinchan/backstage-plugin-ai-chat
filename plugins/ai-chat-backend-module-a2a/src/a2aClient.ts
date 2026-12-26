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
import { A2AAuthResolver } from './A2AAuthResolver';
import type { A2ARuntimeOptions } from './config';
import { assertSafeA2AUrl, type DnsLookupFn } from './ssrf';

type CachedCard = {
  card: AgentCard;
  expiresAt: number;
};

export type A2AClientAuthContext = {
  targetId?: string;
  userRef?: string;
  idpToken?: string;
  signal?: AbortSignal;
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
 * Creates a reusable Agent Card + authenticated A2A `Client` resolver shared
 * by `runtime: a2a`, `a2a:*` Actions, and `A2AOAuthManager`. Every endpoint
 * and card interface goes through SSRF validation, and all auth modes go
 * through {@link A2AAuthResolver}.
 */
export function createA2AClientResolver(deps: {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => number;
  authResolver?: A2AAuthResolver;
}) {
  const cardCache = new Map<string, CachedCard>();
  const now = deps.now ?? (() => Date.now());
  const authResolver =
    deps.authResolver ??
    new A2AAuthResolver({
      fetchImpl: deps.fetchImpl,
      dnsLookup: deps.dnsLookup,
      now: deps.now,
    });

  async function resolveCard(options: A2ARuntimeOptions): Promise<AgentCard> {
    const urlOptions = {
      allowHttp: options.allowHttp,
      allowPrivateNetwork: options.allowPrivateNetwork,
      dnsLookup: deps.dnsLookup,
    };

    await assertSafeA2AUrl(options.agentCardUrl, urlOptions);

    const cacheKey = `${options.agentCardUrl}|${options.agentCardPath ?? ''}`;
    const cached = cardCache.get(cacheKey);
    if (cached && cached.expiresAt > now()) {
      return cached.card;
    }

    const cardFetch = authResolver.createCardFetch(options);
    const cardResolver = new DefaultAgentCardResolver({
      fetchImpl: cardFetch,
      legacyCompat: { enabled: true },
    });

    const { baseUrl, path } = resolveCardFetchArgs(options);
    const card = await cardResolver.resolve(baseUrl, path);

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

    return card;
  }

  async function resolveCardAndClient(
    options: A2ARuntimeOptions,
    authCtx: A2AClientAuthContext = {},
  ): Promise<{
    card: AgentCard;
    client: Client;
  }> {
    const card = await resolveCard(options);
    const authorizedFetch = await authResolver.createAuthorizedFetch({
      targetId: authCtx.targetId ?? options.agentCardUrl,
      options,
      card,
      userRef: authCtx.userRef,
      idpToken: authCtx.idpToken,
      signal: authCtx.signal,
    });

    const cardResolver = new DefaultAgentCardResolver({
      fetchImpl: authorizedFetch,
      legacyCompat: { enabled: true },
    });

    const factory = new ClientFactory({
      transports: [
        new JsonRpcTransportFactory({
          fetchImpl: authorizedFetch,
          legacyCompat: { enabled: true },
        }),
        new RestTransportFactory({
          fetchImpl: authorizedFetch,
          legacyCompat: { enabled: true },
        }),
      ],
      cardResolver,
    });

    const client = await factory.createFromAgentCard(card);
    return { card, client };
  }

  resolveCardAndClient.resolveCard = resolveCard;
  return resolveCardAndClient;
}
