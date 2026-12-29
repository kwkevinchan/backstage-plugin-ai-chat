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

import type { Translate } from '../translation';

/**
 * A text that a hook keeps until it is drawn. A sentence of the plugin is kept
 * as the way to say it, so that it is in the language of the screen; a text of
 * another source is kept as it is.
 */
export type UiText = string | { say(t: Translate): string };

/** The text, in the language of the screen. */
export function textOf(t: Translate, text: UiText): string {
  return typeof text === 'string' ? text : text.say(t);
}
