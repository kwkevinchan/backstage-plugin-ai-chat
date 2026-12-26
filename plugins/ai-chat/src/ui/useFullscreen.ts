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

import { useCallback, useEffect, useState } from 'react';
import { isUnhandledEscape, OVERLAY_SELECTOR } from './overlays';

/**
 * The fullscreen mode of the chat page: it stops the page behind from
 * scrolling, and Escape leaves it unless something is open above it
 * (`covered`, or any overlay in the document).
 */
export function useFullscreen(covered: boolean) {
  const [fullscreen, setFullscreen] = useState(false);
  const toggleFullscreen = useCallback(
    () => setFullscreen(current => !current),
    [],
  );

  useEffect(() => {
    if (!fullscreen) return undefined;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledEscape(event)) return;
      if (covered || document.querySelector(OVERLAY_SELECTOR)) {
        return;
      }
      event.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [covered, fullscreen]);

  return { fullscreen, toggleFullscreen };
}
