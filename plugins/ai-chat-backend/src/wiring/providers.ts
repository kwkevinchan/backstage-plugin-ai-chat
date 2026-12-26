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

import { InputError } from '@backstage/errors';
import {
  createOAuth2ClientCredentialsFetch,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * The built-in factories and those of the modules, by name. Refuses a name
 * that is taken, and an entry of `configured` whose provider nobody has.
 */
export function providerFactories<Factory>(
  kind: 'model' | 'embedding',
  builtIn: ReadonlyMap<string, Factory>,
  registered: ReadonlyMap<string, Factory>,
  configured: ReadonlyMap<string, { provider: string }>,
): Map<string, Factory> {
  const factories = new Map(builtIn);
  for (const [name, factory] of registered) {
    if (factories.has(name)) {
      throw new InputError(`${kind} provider ${name} is already registered`);
    }
    factories.set(name, factory);
  }
  for (const [id, { provider }] of configured) {
    if (!factories.has(provider)) {
      throw new InputError(`${kind} ${id}: unknown provider ${provider}`);
    }
  }
  return factories;
}

/** `baseFetch`, with the client credentials of the provider when it has some. */
export function resolveFetch(
  baseFetch: typeof fetch | undefined,
  auth: ProviderAuthConfig | undefined,
): typeof fetch | undefined {
  if (!auth) return baseFetch;
  return createOAuth2ClientCredentialsFetch(
    auth,
    baseFetch ? { fetchImpl: baseFetch } : {},
  );
}
