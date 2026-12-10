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
import {
  appThemeApiRef,
  useApiHolder,
  type AppThemeApi,
} from '@backstage/core-plugin-api';

export type ThemeMode = 'light' | 'dark';

function resolveThemeMode(
  themeApi: AppThemeApi | undefined,
  activeId?: string,
): ThemeMode {
  if (themeApi) {
    const id = activeId ?? themeApi.getActiveThemeId();
    const matched = themeApi.getInstalledThemes().find(t => t.id === id);
    if (matched?.variant === 'dark') return 'dark';
    if (matched?.variant === 'light') return 'light';
    if (id && id.toLowerCase().includes('dark')) return 'dark';
  }
  if (typeof document !== 'undefined') {
    const attr =
      document.documentElement.getAttribute('data-theme-mode') ??
      document.body?.getAttribute('data-theme-mode');
    if (attr === 'dark') return 'dark';
    if (attr === 'light') return 'light';
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

/**
 * Tracks Backstage's active light/dark theme variant via `appThemeApiRef`,
 * falling back to `data-theme-mode` attributes and system color scheme.
 */
export function useThemeMode(): ThemeMode {
  const themeApi = useApiHolder().get(appThemeApiRef);
  const [mode, setMode] = useState<ThemeMode>(() => resolveThemeMode(themeApi));

  useEffect(() => {
    setMode(resolveThemeMode(themeApi));

    const subscription = themeApi?.activeThemeId$().subscribe(nextId => {
      setMode(resolveThemeMode(themeApi, nextId));
    });

    let observer: MutationObserver | undefined;
    if (
      typeof MutationObserver !== 'undefined' &&
      typeof document !== 'undefined'
    ) {
      observer = new MutationObserver(() => {
        setMode(resolveThemeMode(themeApi));
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme-mode'],
      });
      if (document.body) {
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['data-theme-mode'],
        });
      }
    }

    return () => {
      subscription?.unsubscribe();
      observer?.disconnect();
    };
  }, [themeApi]);

  return mode;
}
