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

import { AsyncLocalStorage } from 'node:async_hooks';
import type { DispatchAuth } from '../../application/dispatchContext';
import type { Logger } from '../../application/ports';

export type {
  DispatchAuth,
  DispatchTrigger,
} from '../../application/dispatchContext';

const storage = new AsyncLocalStorage<DispatchAuth>();

/** Request-scoped dispatch auth. Async work started inside `run` keeps it. */
export const dispatchAuth = {
  current(): DispatchAuth | undefined {
    return storage.getStore();
  },
  run<T>(value: DispatchAuth, fn: () => T): T {
    return storage.run(value, fn);
  },
};

/** Header the browser sends. Express matches it without regard to case. */
export const IDP_TOKEN_HEADER = 'AI-Chat-IdP-Token';

/** A token longer than this is ignored. The value is never logged. */
export const MAX_IDP_TOKEN_LENGTH = 16_384;

/**
 * The identity-provider token of this request, or undefined when the header
 * is absent, empty, or longer than the cap. The token is not logged.
 */
export function readIdpToken(
  req: { header(name: string): string | undefined },
  logger: Logger,
): string | undefined {
  const value = req.header(IDP_TOKEN_HEADER);
  if (typeof value !== 'string') return undefined;
  const token = value.trim();
  if (!token) return undefined;
  if (token.length > MAX_IDP_TOKEN_LENGTH) {
    logger.warn('identity token header ignored', { reason: 'too-long' });
    return undefined;
  }
  return token;
}
