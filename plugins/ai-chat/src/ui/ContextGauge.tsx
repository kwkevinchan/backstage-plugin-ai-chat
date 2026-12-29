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
import { computeContextGauge } from '../domain/contextGauge';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

export interface ContextGaugeProps {
  /** Single-step input tokens of the latest model call. Hidden when absent. */
  inputTokens?: number;
  /** Configured context token budget (`aiChat.context.tokenBudget`). */
  tokenBudget?: number;
}

const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Compact circular ring + percentage pill showing how much of the session's
 * context token budget the latest model call used. Hidden until usage exists.
 */
export function ContextGauge(props: ContextGaugeProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const state = computeContextGauge(t, props.inputTokens, props.tokenBudget);
  if (!state) return null;

  const dashOffset = RING_CIRCUMFERENCE * (1 - state.percent / 100);

  return (
    <span
      className={cx('chat-context-gauge', `chat-context-gauge-${state.level}`)}
      role="status"
      aria-label={`Context usage: ${state.label}`}
      title={state.label}
      data-level={state.level}
    >
      <svg
        className={cx('chat-context-gauge-ring')}
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden="true"
      >
        <circle
          className={cx('chat-context-gauge-track')}
          cx="8"
          cy="8"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2"
        />
        <circle
          className={cx('chat-context-gauge-fill')}
          cx="8"
          cy="8"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      </svg>
      <span className={cx('chat-context-gauge-pct')}>{state.percent}%</span>
    </span>
  );
}
