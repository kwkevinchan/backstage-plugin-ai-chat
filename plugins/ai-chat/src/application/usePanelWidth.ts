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
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export const PANEL_WIDTH_STORAGE_KEY = 'ai-chat:panel-width';
export const PANEL_DEFAULT_WIDTH = 440;
export const PANEL_MIN_WIDTH = 360;
export const PANEL_MAX_VW_RATIO = 0.8;
const PANEL_KEYBOARD_STEP = 24;

function currentViewportWidth(): number {
  if (typeof window === 'undefined' || !Number.isFinite(window.innerWidth)) {
    return 1280;
  }
  return window.innerWidth;
}

/** Maximum pixel width allowed for the given viewport (`80vw`, at least `PANEL_MIN_WIDTH`). */
export function maxPanelWidth(viewportWidth = currentViewportWidth()): number {
  return Math.max(
    PANEL_MIN_WIDTH,
    Math.floor(viewportWidth * PANEL_MAX_VW_RATIO),
  );
}

/** Clamps a candidate width into `[PANEL_MIN_WIDTH, maxPanelWidth(viewportWidth)]`. */
export function clampPanelWidth(
  width: number,
  viewportWidth = currentViewportWidth(),
): number {
  const max = maxPanelWidth(viewportWidth);
  if (!Number.isFinite(width) || width <= 0) {
    return Math.min(PANEL_DEFAULT_WIDTH, max);
  }
  return Math.min(Math.max(Math.round(width), PANEL_MIN_WIDTH), max);
}

export function readStoredPanelWidth(
  viewportWidth = currentViewportWidth(),
): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return clampPanelWidth(PANEL_DEFAULT_WIDTH, viewportWidth);
    }
    const raw = window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY);
    if (raw === null) {
      return clampPanelWidth(PANEL_DEFAULT_WIDTH, viewportWidth);
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return clampPanelWidth(PANEL_DEFAULT_WIDTH, viewportWidth);
    }
    return clampPanelWidth(parsed, viewportWidth);
  } catch {
    return clampPanelWidth(PANEL_DEFAULT_WIDTH, viewportWidth);
  }
}

export function writeStoredPanelWidth(width: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Ignore storage errors (private mode, quota, disabled storage).
  }
}

/**
 * Manages the resizable width of the right-docked `AiChatPanel`, clamping
 * between `360px` and `80vw`, syncing with `localStorage`, and exposing
 * pointer + keyboard separator handle props.
 */
export function usePanelWidth() {
  const [viewportWidth, setViewportWidth] = useState(currentViewportWidth);
  const [width, setWidth] = useState(() => readStoredPanelWidth(viewportWidth));
  const [resizing, setResizing] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;
  const cleanupRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => {
      const nextViewport = currentViewportWidth();
      setViewportWidth(nextViewport);
      setWidth(prev => clampPanelWidth(prev, nextViewport));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      cleanupRef.current?.();
    };
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || typeof window === 'undefined') return;
    event.preventDefault();
    cleanupRef.current?.();
    setResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const vp = currentViewportWidth();
      const next = clampPanelWidth(vp - moveEvent.clientX, vp);
      widthRef.current = next;
      setWidth(next);
    };

    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      cleanupRef.current = undefined;
      setResizing(false);
      writeStoredPanelWidth(widthRef.current);
    };

    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, []);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    const vp = currentViewportWidth();
    let next: number | undefined;
    if (event.key === 'ArrowLeft') {
      next = clampPanelWidth(widthRef.current + PANEL_KEYBOARD_STEP, vp);
    } else if (event.key === 'ArrowRight') {
      next = clampPanelWidth(widthRef.current - PANEL_KEYBOARD_STEP, vp);
    } else if (event.key === 'Home') {
      next = PANEL_MIN_WIDTH;
    } else if (event.key === 'End') {
      next = maxPanelWidth(vp);
    }
    if (next !== undefined) {
      event.preventDefault();
      widthRef.current = next;
      setWidth(next);
      writeStoredPanelWidth(next);
    }
  }, []);

  const maxWidth = maxPanelWidth(viewportWidth);

  return {
    width,
    resizing,
    handleProps: {
      role: 'separator' as const,
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Resize AI chat panel',
      'aria-valuemin': PANEL_MIN_WIDTH,
      'aria-valuemax': maxWidth,
      'aria-valuenow': width,
      tabIndex: 0,
      onPointerDown,
      onKeyDown,
    },
  };
}
