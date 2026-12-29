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

import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { ChatSummaryData } from '../domain/types';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

/**
 * A summary of the earlier conversation, closed until the user opens it. The
 * assistant reads it in place of the messages it covers.
 */
export function SummaryBlock({ data }: { data: ChatSummaryData }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  return (
    <details className={cx('chat-summary')}>
      <summary>Summary of the earlier conversation</summary>
      <div className={cx('chat-summary-body')}>
        <p className={cx('chat-summary-note')}>
          {data.userMessages === 1
            ? t('summary.noteFirst')
            : t('summary.note', { number: String(data.userMessages) })}
        </p>
        <div className={cx('chat-summary-text')}>{data.text}</div>
      </div>
    </details>
  );
}
