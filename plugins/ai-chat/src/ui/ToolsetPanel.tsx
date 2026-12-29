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

import { RiArrowRightSLine, RiToolsLine } from '@remixicon/react';
import type { ChatToolset } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

export interface ToolsetPanelProps {
  toolsets: ChatToolset[];
  enabled: string[];
  disabled?: boolean;
  onDemandCount?: number;
  onChange(enabled: string[]): void;
}

/** The toolsets of a session, each with a switch. */
export function ToolsetPanel(props: ToolsetPanelProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { toolsets, enabled, onDemandCount } = props;
  if (toolsets.length === 0) return null;
  const toggle = (id: string, on: boolean) =>
    props.onChange(
      on
        ? [...enabled.filter(e => e !== id), id]
        : enabled.filter(e => e !== id),
    );
  return (
    <details className={cx('chat-toolsets')}>
      <summary>
        <RiToolsLine size="1em" aria-hidden="true" />
        <span>
          Toolsets ({toolsets.filter(({ id }) => enabled.includes(id)).length}{' '}
          of {toolsets.length} on)
        </span>
        <RiArrowRightSLine
          size="1em"
          className={cx('chat-tool-chevron')}
          aria-hidden="true"
        />
      </summary>
      <div className={cx('chat-toolsets-list')}>
        {toolsets.map(toolset => (
          <label key={toolset.id}>
            <input
              type="checkbox"
              checked={enabled.includes(toolset.id)}
              disabled={props.disabled}
              onChange={event => toggle(toolset.id, event.target.checked)}
            />{' '}
            {toolset.title ?? toolset.id}
            {toolset.egress && (
              <span className={cx('chat-id')}> {t('toolsets.egress')}</span>
            )}
          </label>
        ))}
      </div>
      {onDemandCount !== undefined && onDemandCount > 0 && (
        <p className={cx('chat-toolsets-ondemand')}>
          {t('toolsets.onDemand', { count: onDemandCount })}
        </p>
      )}
    </details>
  );
}
