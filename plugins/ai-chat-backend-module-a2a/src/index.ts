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

/**
 * Optional Backstage AI Chat backend module for A2A Protocol external agents
 * and AsyncTask dispatch/status actions.
 *
 * @packageDocumentation
 */

export { aiChatA2AModule as default, aiChatA2AModule } from './module';
export { A2AAuthRequiredError } from './A2AAuthResolver';
export {
  A2A_RUNTIME_ID,
  createA2AAgentRuntime,
  type A2AAgentRuntimeDeps,
} from './a2aRuntime';
export {
  readA2ATargetsFromConfig,
  registerA2AActions,
  type A2AActionTarget,
  type RegisterA2AActionsDeps,
} from './actions';
export {
  parseA2ARuntimeOptions,
  type A2AAuthOptions,
  type A2AOAuthGlobalConfig,
  type A2AOAuthUserAuthOptions,
  type A2ARuntimeOptions,
  type A2ATokenExchangeAuthOptions,
} from './config';
export {
  assertSafeA2AUrl,
  type DnsLookupFn,
  type SafeUrlOptions,
} from './ssrf';
