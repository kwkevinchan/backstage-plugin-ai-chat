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

import { useEffect, useState } from 'react';
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';

/** Delay before retrying a failed `GET /input-config` call (ms). */
export const INPUT_CONFIG_RETRY_DELAY_MS = 1_500;

/**
 * What a message may carry. `undefined` until the answer arrives, and when the
 * request fails: retries once before staying without config.
 */
export function useInputConfig(
  api: AiChatApi,
  enabled = true,
): ChatInputConfig | undefined {
  const [config, setConfig] = useState<ChatInputConfig>();
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const load = (attemptsLeft: number) => {
      api.getInputConfig().then(
        value => {
          if (!cancelled) setConfig(value);
        },
        () => {
          if (cancelled || attemptsLeft <= 0) return;
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            if (!cancelled) load(attemptsLeft - 1);
          }, INPUT_CONFIG_RETRY_DELAY_MS);
        },
      );
    };

    load(1);

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
      }
    };
  }, [api, enabled]);
  return enabled ? config : undefined;
}
