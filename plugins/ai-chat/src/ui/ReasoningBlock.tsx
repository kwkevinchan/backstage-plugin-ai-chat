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

import { cx } from './styles';

/**
 * The reasoning the model sent in one step, closed until the user opens it.
 * It is plain text: the model wrote it, so no Markdown or HTML is rendered.
 */
export function ReasoningBlock({ text }: { text: string }) {
  if (!text) return null;
  return (
    <details className={cx('chat-reasoning')}>
      <summary>Reasoning</summary>
      <div className={cx('chat-reasoning-text')}>{text}</div>
    </details>
  );
}
