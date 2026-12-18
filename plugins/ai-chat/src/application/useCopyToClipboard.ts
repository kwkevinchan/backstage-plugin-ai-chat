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

import { useCallback, useEffect, useRef, useState } from 'react';

export const COPIED_RESET_MS = 2000;

export interface CopyToClipboardState {
  copied: boolean;
  copy(text: string): Promise<boolean>;
}

/**
 * Copies plain text to the system clipboard and sets `copied` for a short
 * visual confirmation window. Fails quietly (returns `false`, never throws)
 * when `navigator.clipboard.writeText` is unavailable or denied.
 */
export function useCopyToClipboard(
  resetMs = COPIED_RESET_MS,
): CopyToClipboardState {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== undefined) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        if (
          typeof navigator === 'undefined' ||
          typeof navigator.clipboard?.writeText !== 'function'
        ) {
          return false;
        }
        await navigator.clipboard.writeText(text);
        if (!mountedRef.current) return true;
        setCopied(true);
        if (timerRef.current !== undefined) {
          clearTimeout(timerRef.current);
        }
        timerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopied(false);
        }, resetMs);
        return true;
      } catch {
        if (mountedRef.current) setCopied(false);
        return false;
      }
    },
    [resetMs],
  );

  return { copied, copy };
}
