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

import { createApiRef } from '@backstage/core-plugin-api';
import type { ChatPageContext } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/**
 * Structured page context contributed by a mounted plugin page component.
 *
 * All fields are treated as untrusted client input by the backend: they are
 * redacted for secrets, bounded in size, wrapped in a per-run boundary nonce,
 * and `actions` are intersected with the tools offered to the current session.
 *
 * @public
 */
export interface PageContextContribution {
  /** Optional human-readable label for the current page. */
  label?: string;
  /** Optional catalog entity reference (for example `component:default/payments`). */
  entityRef?: string;
  /** Optional key/value parameters describing the current view. */
  params?: Record<string, string>;
  /** Optional tool ids relevant to inspecting or acting on this page. */
  actions?: readonly string[];
  /**
   * Optional untrusted structured state (such as a form draft or chart
   * summary) that is not captured from the visible DOM.
   */
  data?: ChatPageContext['data'];
}

/**
 * Static page context contribution or lazy callback evaluated on demand when
 * a message is sent, inserted, or queued.
 *
 * @public
 */
export type PageContextProvider =
  | PageContextContribution
  | (() => PageContextContribution | undefined);

/**
 * Utility API through which mounted plugin page components contribute
 * structured page context to the AI chat panel.
 *
 * Nested registrations resolve in LIFO order (most specific / most recently
 * mounted component wins). When a provider returns `undefined` or throws,
 * evaluation falls through to the next active registration.
 *
 * @public
 */
export interface AiChatPageContextApi {
  /**
   * Registers a lazy page context provider. Returns an idempotent unregister
   * callback to call on unmount.
   */
  register(provider: () => PageContextContribution | undefined): () => void;
  /**
   * Evaluates active providers from most recently mounted to oldest and
   * returns the first defined contribution, or `undefined` when none is active.
   */
  getCurrent(): PageContextContribution | undefined;
}

/**
 * Optional page context registry API. The AI chat plugin provides the default
 * implementation in both the legacy and new frontend systems. Other plugins
 * typically interact with it via {@link useAiChatPageContext}.
 *
 * @public
 */
export const aiChatPageContextApiRef = createApiRef<AiChatPageContextApi>({
  id: 'plugin.ai-chat.page-context',
});
