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

import {
  createExtensionPoint,
  type ExtensionPoint,
} from '@backstage/backend-plugin-api';
import type { Notifier } from './application/ports';

/**
 * Where the Signals module installs the notifier. The plugin registers it
 * without importing `@backstage/plugin-signals-node`: Backstage 1.56 has no
 * optional service, so a plugin that required Signals would not start without
 * it.
 */
export interface AiChatSignalsExtension {
  setNotifier(notifier: Notifier): void;
}

/** @internal */
export const aiChatSignalsExtensionPoint: ExtensionPoint<AiChatSignalsExtension> =
  createExtensionPoint<AiChatSignalsExtension>({
    id: 'ai-chat.signals',
  });
