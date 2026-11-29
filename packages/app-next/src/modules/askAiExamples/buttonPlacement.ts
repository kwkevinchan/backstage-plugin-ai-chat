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

export type Size = { width: number; height: number };

/** The space between the selection and the button. */
export const gap = 6;

/**
 * The size of a small button with a short label, used before the button has
 * been drawn once and can be measured.
 */
export const estimatedButtonSize: Size = { width: 72, height: 32 };

/**
 * Where the button goes, in window coordinates: under the selection, or over
 * it when the space under it is too small, and never past the left or the
 * right edge of the window.
 */
export function placeButton(
  selection: { left: number; top: number; bottom: number },
  button: Size,
  viewport: Size,
): { left: number; top: number } {
  const below = selection.bottom + gap;
  const top =
    below + button.height > viewport.height
      ? selection.top - gap - button.height
      : below;
  const left = Math.max(
    0,
    Math.min(selection.left, viewport.width - button.width),
  );
  return { left, top };
}
