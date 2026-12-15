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

import { useLayoutEffect } from 'react';
import { useApiHolder } from '@backstage/core-plugin-api';
import { AiChatClient } from '../adapters/AiChatClient';
import { aiChatIdpTokenApiRef, type AiChatApi } from '../api';

/**
 * Binds the app's identity-provider token API onto the chat client, when the
 * app provided one. A layout effect runs before child effects that send a
 * message, so the first request of the page can carry the token. The client
 * ignores the binding when token exchange is off.
 */
export function useBindIdpToken(api: AiChatApi): void {
  const holder = useApiHolder();
  const tokenApi = holder.get(aiChatIdpTokenApiRef);
  useLayoutEffect(() => {
    if (!(api instanceof AiChatClient)) return undefined;
    api.bindIdpToken(tokenApi);
    return () => api.bindIdpToken(undefined);
  }, [api, tokenApi]);
}
