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

import type { ChatQuickPrompt } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useAppLanguage } from '../application/useAppLanguage';
import { cx } from './styles';

interface PromptGroup {
  category?: string;
  items: ChatQuickPrompt[];
}

function groupQuickPrompts(prompts: readonly ChatQuickPrompt[]): PromptGroup[] {
  const groups: PromptGroup[] = [];
  const byCategory = new Map<string | undefined, PromptGroup>();
  for (const item of prompts) {
    const key = item.category;
    let group = byCategory.get(key);
    if (!group) {
      group = { ...(key !== undefined ? { category: key } : {}), items: [] };
      byCategory.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

/** The card with its texts in the language of the app, when it has them. */
function inLanguage(card: ChatQuickPrompt, language: string): ChatQuickPrompt {
  const { translations = {}, ...own } = card;
  return Object.hasOwn(translations, language)
    ? { ...own, ...translations[language] }
    : own;
}

export interface QuickPromptsProps {
  /** Starter prompts configured via `aiChat.quickPrompts`. */
  prompts?: readonly ChatQuickPrompt[];
  /** Disables cards while the first message is being sent. */
  disabled?: boolean;
  /** Called with the card as it is shown, when the user selects it. */
  onSelect: (prompt: ChatQuickPrompt) => void;
}

/**
 * Starter prompt cards rendered on an empty chat page. Cards are grouped by
 * `category` in order of first appearance; nothing renders when absent or empty.
 */
export function QuickPrompts(props: QuickPromptsProps): JSX.Element | null {
  const { prompts, disabled, onSelect } = props;
  const language = useAppLanguage();
  if (!prompts || prompts.length === 0) return null;
  const groups = groupQuickPrompts(
    prompts.map(card => inLanguage(card, language)),
  );

  return (
    <div className={cx('quick-prompts')} aria-label="Quick prompts">
      {groups.map((group, groupIndex) => (
        <section
          // eslint-disable-next-line react/no-array-index-key
          key={group.category ?? `group-${groupIndex}`}
          className={cx('quick-prompts-group')}
          aria-label={group.category ?? 'Suggested prompts'}
        >
          {group.category && (
            <h3 className={cx('quick-prompts-category')}>{group.category}</h3>
          )}
          <div className={cx('quick-prompts-grid')}>
            {group.items.map((item, itemIndex) => (
              <button
                // eslint-disable-next-line react/no-array-index-key
                key={`${group.category ?? ''}:${item.title}:${itemIndex}`}
                type="button"
                className={cx('quick-prompt-card')}
                disabled={disabled}
                onClick={() => onSelect(item)}
              >
                <span className={cx('quick-prompt-title')}>{item.title}</span>
                <span className={cx('quick-prompt-description')}>
                  {item.description}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
