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

/** The menus, popovers and dialogs that can be open above the chat. */
export const OVERLAY_SELECTOR = [
  '[role="menu"]',
  '[role="listbox"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[data-react-aria-top-layer]',
  '.react-aria-Popover',
  '.react-aria-ModalOverlay',
  '.react-aria-Underlay',
].join(',');

/**
 * Whether the key is an Escape that nothing has handled yet and that does not
 * end a composition of an input method (keyCode 229 in some browsers).
 */
export function isUnhandledEscape(event: KeyboardEvent): boolean {
  return (
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229
  );
}
