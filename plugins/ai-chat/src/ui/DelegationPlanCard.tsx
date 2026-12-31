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
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type {
  DelegationDraft,
  ExecutionPlanStep,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { formatBudgetLimit } from './formatBudgetLimit';
import { formatTime } from './formatTime';
import { cx } from './styles';

export interface DelegationPlanCardProps {
  draft: DelegationDraft;
  busy?: boolean;
  error?: UiText;
  onConfirm(draftId: string): void;
  onReject(draftId: string): void;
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

/** Longer text is folded, so the buttons of the card stay close. */
const MAX_INLINE_CHARS = 200;

type StepField = { name: string; value: string };

/** What the step runs with: a workflow gets its input, an agent the rest. */
function fieldsOf(step: ExecutionPlanStep): StepField[] {
  const values: Record<string, unknown> =
    step.kind === 'workflow'
      ? step.input ?? {}
      : {
          instructions: step.instructions,
          role: step.role,
          repo: step.repo,
          baseBranch: step.baseBranch,
          verifyCommands: step.verifyCommands?.join('\n'),
          verifyCwd: step.verifyCwd,
          publishPr: step.publishPr,
          prTitle: step.prTitle,
        };
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ({
      name,
      value: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    }));
}

function StepFields(props: { step: ExecutionPlanStep }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { step } = props;
  const fields = fieldsOf(step);
  if (fields.length === 0) {
    return step.kind === 'workflow' ? (
      <span className={cx('delegation-step-dod')}>
        {t('delegationPlan.noInput')}
      </span>
    ) : null;
  }
  return (
    <dl
      className={cx('delegation-step-fields')}
      aria-label={
        step.kind === 'workflow' ? 'Workflow input' : 'Agent instructions'
      }
    >
      {fields.map(({ name, value }) => (
        <div key={name} className={cx('delegation-step-field')}>
          <dt>{name}</dt>
          <dd>
            {value.length > MAX_INLINE_CHARS ? (
              <details>
                <summary>
                  Show full text ({value.length.toLocaleString()} characters)
                </summary>
                <pre className={cx('delegation-step-text')} aria-label={name}>
                  {value}
                </pre>
              </details>
            ) : (
              value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Confirmation card for a drafted delegated execution plan. Displays the goal,
 * workspace choice, frozen brief, ordered steps (with entityRef, kind,
 * approval gate badges, and what each step runs with), read-only tools, write-scope warning, frozen
 * `denyEntities`, budget caps, and expiry before starting the workflow.
 */
export function DelegationPlanCard(props: DelegationPlanCardProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { draft, busy = false, error, onConfirm, onReject } = props;
  const { plan } = draft;
  const directWriteSet = new Set(plan.directWriteTools);
  const otherAllowedTools = plan.allowedTools.filter(
    toolId => !directWriteSet.has(toolId),
  );
  // A step with `publishPr` runs as a child workflow too.
  const hasWorkflowSteps = plan.steps.some(
    step => step.kind === 'workflow' || step.publishPr,
  );
  const hasWriteSteps =
    hasWorkflowSteps || plan.steps.some(step => step.role === 'coder');
  const hasDirectWrites = plan.directWriteTools.length > 0;
  const requiresWriteWarning = hasDirectWrites || hasWriteSteps;
  const expiresAt = plan.expiresAt ?? draft.expiresAt;

  return (
    <section
      className={cx('delegation-card')}
      aria-label="Delegated execution plan confirmation"
      data-testid="delegation-plan-card"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          {t('delegationPlan.title')}
        </h3>
        <span className={cx('delegation-card-expiry')}>
          Expires {formatTime(expiresAt)}
        </span>
      </div>

      <p className={cx('delegation-card-goal')}>{plan.goal}</p>

      <div className={cx('delegation-budget-row')}>
        <span>
          Workspace: <strong>{plan.workspaceId ?? 'New workspace'}</strong>
        </span>
        {plan.brief?.skills && plan.brief.skills.length > 0 && (
          <span>
            Skills: <strong>{plan.brief.skills.join(', ')}</strong>
          </span>
        )}
      </div>

      {plan.brief?.instructions &&
        plan.brief.instructions.trim() !== plan.goal.trim() && (
          <div className={cx('delegation-section')}>
            <div className={cx('delegation-section-label')}>Brief</div>
            <p className={cx('delegation-card-brief')}>
              {plan.brief.instructions}
            </p>
          </div>
        )}

      <div className={cx('delegation-section')}>
        <div className={cx('delegation-section-label')}>
          Steps ({plan.steps.length})
        </div>
        <ol className={cx('delegation-steps-list')}>
          {plan.steps.map(step => (
            <li key={step.id} className={cx('delegation-step-item')}>
              <div className={cx('delegation-step-header')}>
                <strong>{step.title}</strong>
                {step.kind === 'workflow' && (
                  <span className={cx('delegation-step-badge')}>Workflow</span>
                )}
                {step.role === 'coder' && (
                  <span className={cx('delegation-step-badge')}>Coder</span>
                )}
                {step.requiresApproval && (
                  <span className={cx('delegation-step-badge-approval')}>
                    Requires approval
                  </span>
                )}
              </div>
              {step.entityRef && (
                <code className={cx('delegation-tool-chip')}>
                  {step.entityRef}
                </code>
              )}
              <span className={cx('delegation-step-dod')}>DoD: {step.dod}</span>
              <StepFields step={step} />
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

      {requiresWriteWarning && (
        <div
          className={cx('delegation-direct-writes')}
          role="alert"
          data-testid="delegation-direct-writes-warning"
        >
          <div className={cx('delegation-direct-writes-title')}>
            {hasDirectWrites
              ? t('delegationPlan.writeTools', {
                  number: String(plan.directWriteTools.length),
                })
              : t('delegationPlan.writeSteps')}
          </div>
          {hasDirectWrites && (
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
          )}
        </div>
      )}

      {plan.denyEntities && plan.denyEntities.length > 0 && (
        <div className={cx('delegation-section')}>
          <div className={cx('delegation-section-label')}>
            Denied entities ({plan.denyEntities.length})
          </div>
          <div className={cx('delegation-tool-chips')}>
            {plan.denyEntities.map(pattern => (
              <code key={pattern} className={cx('delegation-tool-chip')}>
                {pattern}
              </code>
            ))}
          </div>
        </div>
      )}

      <div className={cx('delegation-budget-row')}>
        <span>
          Max tokens:{' '}
          <strong>{formatBudgetLimit(plan.budget.maxTotalTokens)}</strong>
        </span>
        <span>
          Max tool calls:{' '}
          <strong>{formatBudgetLimit(plan.budget.maxToolCalls)}</strong>
        </span>
        <span>
          Max steps: <strong>{formatBudgetLimit(plan.budget.maxSteps)}</strong>
        </span>
        <span>
          Max wall clock:{' '}
          <strong>
            {formatBudgetLimit(plan.budget.maxWallClockSeconds, formatDuration)}
          </strong>
        </span>
      </div>
      {hasWorkflowSteps && (
        <span className={cx('delegation-step-dod')}>
          {t('delegationPlan.agentLimits')}
        </span>
      )}

      {error && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, error)}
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
          {busy ? 'Redirecting…' : 'Authorize & start'}
        </Button>
      </div>
    </section>
  );
}
