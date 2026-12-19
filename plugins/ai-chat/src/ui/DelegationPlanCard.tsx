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

import { Button } from '@backstage/ui';
import type { DelegationDraft } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

export interface DelegationPlanCardProps {
  draft: DelegationDraft;
  busy?: boolean;
  error?: string;
  onConfirm(draftId: string): void;
  onReject(draftId: string): void;
}

function formatExpiry(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function formatDuration(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) {
    return `${seconds / 3600}h`;
  }
  if (seconds >= 60 && seconds % 60 === 0) {
    return `${seconds / 60}m`;
  }
  return `${seconds}s`;
}

/**
 * Confirmation card for a drafted delegated execution plan. Shows the goal,
 * ordered steps with Definition of Done, read-only tools, highlighted
 * unattended write tools, budget caps, and expiry time before any delegation
 * grant is issued.
 */
export function DelegationPlanCard(props: DelegationPlanCardProps) {
  const { draft, busy = false, error, onConfirm, onReject } = props;
  const { plan } = draft;
  const directWriteSet = new Set(plan.directWriteTools);
  const otherAllowedTools = plan.allowedTools.filter(
    t => !directWriteSet.has(t),
  );
  const hasDirectWrites = plan.directWriteTools.length > 0;
  const expiresAt = plan.expiresAt ?? draft.expiresAt;

  return (
    <section
      className={cx('delegation-card')}
      aria-label="Delegated execution plan confirmation"
      data-testid="delegation-plan-card"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          Confirm delegated execution plan
        </h3>
        <span className={cx('delegation-card-expiry')}>
          Expires {formatExpiry(expiresAt)}
        </span>
      </div>

      <p className={cx('delegation-card-goal')}>{plan.goal}</p>

      <div className={cx('delegation-section')}>
        <div className={cx('delegation-section-label')}>
          Steps ({plan.steps.length})
        </div>
        <ol className={cx('delegation-steps-list')}>
          {plan.steps.map(step => (
            <li key={step.id} className={cx('delegation-step-item')}>
              <strong>{step.title}</strong>
              <span className={cx('delegation-step-dod')}>DoD: {step.dod}</span>
            </li>
          ))}
        </ol>
      </div>

      {otherAllowedTools.length > 0 && (
        <div className={cx('delegation-section')}>
          <div className={cx('delegation-section-label')}>
            Allowed tools ({otherAllowedTools.length})
          </div>
          <div className={cx('delegation-tool-chips')}>
            {otherAllowedTools.map(toolId => (
              <code key={toolId} className={cx('delegation-tool-chip')}>
                {toolId}
              </code>
            ))}
          </div>
        </div>
      )}

      {hasDirectWrites && (
        <div
          className={cx('delegation-direct-writes')}
          role="alert"
          data-testid="delegation-direct-writes-warning"
        >
          <div className={cx('delegation-direct-writes-title')}>
            Unattended write tools ({plan.directWriteTools.length}) — will run
            without asking again
          </div>
          <div className={cx('delegation-tool-chips')}>
            {plan.directWriteTools.map(toolId => (
              <code
                key={toolId}
                className={cx(
                  'delegation-tool-chip',
                  'delegation-tool-chip-danger',
                )}
              >
                {toolId}
              </code>
            ))}
          </div>
        </div>
      )}

      <div className={cx('delegation-budget-row')}>
        <span>
          Max tokens:{' '}
          <strong>{plan.budget.maxTotalTokens.toLocaleString()}</strong>
        </span>
        <span>
          Max tool calls: <strong>{plan.budget.maxToolCalls}</strong>
        </span>
        <span>
          Max steps: <strong>{plan.budget.maxSteps}</strong>
        </span>
        <span>
          Max wall clock:{' '}
          <strong>{formatDuration(plan.budget.maxWallClockSeconds)}</strong>
        </span>
      </div>

      {error && (
        <div className={cx('chat-error')} role="alert">
          {error}
        </div>
      )}

      <div className={cx('delegation-card-actions')}>
        <Button
          variant="secondary"
          size="small"
          isDisabled={busy}
          onPress={() => onReject(draft.id)}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          size="small"
          isDisabled={busy}
          onPress={() => onConfirm(draft.id)}
        >
          {busy ? 'Confirming…' : 'Confirm & start'}
        </Button>
      </div>
    </section>
  );
}
