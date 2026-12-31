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

import { useId, useState } from 'react';
import { Button, ButtonIcon } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiArrowRightSLine,
  RiCloseLine,
  RiLoader4Line,
} from '@remixicon/react';
import type {
  ChatDelegationStatus,
  ChatDelegationSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatTranslationRef } from '../translation';
import {
  addDismissedDelegation,
  readDismissedDelegations,
} from '../application/dismissedDelegations';
import { textOf, type UiText } from '../domain/uiText';
import { delegationEndText } from '../domain/delegationEnd';
import { formatBudgetLimit } from './formatBudgetLimit';
import { formatTime } from './formatTime';
import { ApprovalInput } from './ApprovalInput';
import { cx } from './styles';

export interface DelegationsPanelProps {
  delegations: ChatDelegationSummary[];
  workflowUiBaseUrl?: string;
  busyDelegationId?: string;
  error?: UiText;
  onApproveStep?(
    delegationId: string,
    stepId: string,
    decision: 'approve' | 'reject',
    inputHash?: string,
  ): void;
  onAppendMessage?(delegationId: string, message: string): Promise<void> | void;
  onStop(delegationId: string): void;
}

const STATUS_LABELS: Record<ChatDelegationStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  waiting_approval: 'Waiting for approval',
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
  timed_out: 'Timed out',
  expired: 'Expired',
};

const STEP_STATUS_LABELS: Record<
  NonNullable<ChatDelegationSummary['steps']>[number]['status'],
  string
> = {
  pending: 'Pending',
  running: 'In progress',
  waiting_approval: 'Waiting for approval',
  completed: 'Completed',
  failed: 'Failed',
};

const ACTIVE_STATUSES: ReadonlySet<ChatDelegationStatus> = new Set([
  'queued',
  'running',
  'waiting_approval',
]);

function isVisibleDelegation(item: ChatDelegationSummary): boolean {
  return (
    ACTIVE_STATUSES.has(item.status) ||
    item.circuitBreakerTripped ||
    item.status === 'failed' ||
    item.status === 'timed_out' ||
    item.status === 'expired'
  );
}

/**
 * What in a delegation waits for the user: a step approval, or an approval or
 * question of a child workflow.
 */
function attentionKeys(item: ChatDelegationSummary): string[] {
  const keys: string[] = [];
  if (item.status === 'waiting_approval' || item.waitingForApproval) {
    keys.push(`approval:${item.id}`);
  }
  if (item.waitingForChildApproval) keys.push(`child:${item.id}`);
  return keys;
}

/**
 * Whether the list of the panel is open. It is open while a delegation waits for
 * the user, until the user closes it. A new reason to look opens it again; a
 * refresh with the same reasons keeps the choice of the user.
 */
function usePanelExpanded(items: ChatDelegationSummary[]) {
  const keys = items.flatMap(attentionKeys);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set(keys));
  const [choice, setChoice] = useState<boolean>();
  const hasNew = keys.some(key => !seen.has(key));
  if (hasNew || keys.length !== seen.size) {
    setSeen(new Set(keys));
    // A list that the user opened stays open.
    if (hasNew && choice === false) setChoice(undefined);
  }
  const expanded = choice ?? keys.length > 0;
  return { expanded, toggle: () => setChoice(!expanded) };
}

function statusLabelOf(item: ChatDelegationSummary): string {
  return item.circuitBreakerTripped
    ? 'Circuit breaker tripped'
    : STATUS_LABELS[item.status];
}

/** The count of delegations for each status, for the closed panel. */
function statusSummary(items: ChatDelegationSummary[]): string {
  const counts = new Map<string, number>();
  for (const item of items) {
    const label = statusLabelOf(item);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => `${count} ${label}`).join(' · ');
}

const PLACEHOLDER = /\{(namespace|workflowId|runId)\}/g;

/**
 * The link to a workflow. A value with placeholders is a template; any other
 * value is a base URL in the format of the Temporal Web UI. A value that is
 * neither an http(s) URL nor a path on this origin gives no link.
 */
export function buildWorkflowUiUrl(
  templateOrBase: string | undefined,
  workflow: { workflowId: string; runId?: string; namespace?: string },
): string | undefined {
  if (!templateOrBase || !isSafeWorkflowUiUrl(templateOrBase)) {
    return undefined;
  }
  const { workflowId, runId, namespace } = workflow;
  if (templateOrBase.search(PLACEHOLDER) === -1) {
    const trimmed = templateOrBase.replace(/\/+$/, '');
    const base = `${trimmed}/workflows/${encodeURIComponent(workflowId)}`;
    return runId ? `${base}/${encodeURIComponent(runId)}` : base;
  }
  const template = runId
    ? templateOrBase
    : templateOrBase.replace(/(\/runs)?\/\{runId\}\/?$/, '');
  const values: Record<string, string> = {
    namespace: namespace || 'default',
    workflowId,
    runId: runId ?? '',
  };
  return template.replace(PLACEHOLDER, (_, name: string) =>
    encodeURIComponent(values[name]),
  );
}

function isSafeWorkflowUiUrl(value: string): boolean {
  return !/[\s\p{Cc}\\]/u.test(value) && /^(https?:\/\/|\/(?!\/))/i.test(value);
}

/**
 * The child workflow of a delegation that waits for an approval of its own.
 * It is answered on that workflow, so there are no buttons to decide it here.
 */
export function ChildApprovalNotice({
  delegation,
  workflowUiBaseUrl,
}: {
  delegation: ChatDelegationSummary;
  workflowUiBaseUrl?: string;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const child = delegation.waitingForApproval
    ? undefined
    : delegation.waitingForChildApproval;
  if (!child) return null;
  const url = buildWorkflowUiUrl(workflowUiBaseUrl, {
    workflowId: child.workflowId,
    runId: child.runId,
    namespace: child.namespace ?? delegation.namespace,
  });
  const name = child.workflowType ?? delegation.currentStep?.title;
  return (
    <div
      className={cx('delegation-approval-box')}
      data-testid={`delegation-child-approval-${delegation.id}`}
    >
      <div className={cx('delegation-approval-title')}>
        {name
          ? t('delegations.childWaitsNamed', { name })
          : t('delegations.childWaits')}
      </div>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={cx('delegation-workflow-link')}
        >
          Review &amp; approve
        </a>
      ) : (
        <code className={cx('delegation-tool-chip')}>{child.workflowId}</code>
      )}
    </div>
  );
}

/** Where the delegation is: the running step, the queue, or a count. */
function StepLine({ item }: { item: ChatDelegationSummary }) {
  if (item.status === 'queued' && item.queuedForQuota) {
    return <span>Queued for quota</span>;
  }
  if (item.status === 'running' && item.currentStep) {
    return (
      <span className={cx('delegation-current-step')}>
        Step {item.currentStepIndex + 1}/{item.totalSteps} ·{' '}
        {item.currentStep.title}
        {item.currentStep.entityRef && (
          <>
            {' '}
            <code className={cx('delegation-tool-chip')}>
              {item.currentStep.entityRef}
            </code>
          </>
        )}
      </span>
    );
  }
  return (
    <span>
      Steps {item.completedSteps}/{item.totalSteps}
    </span>
  );
}

/**
 * Panel displaying active, waiting-approval, and notable terminal external
 * delegations for a session. Supports inline step approval, sending follow-up
 * instructions, opening the external workflow UI, and stopping delegations.
 * The panel is one summary line until a delegation waits for the user, and a
 * delegation that is over can be dismissed.
 */
export function DelegationsPanel(props: DelegationsPanelProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    delegations,
    workflowUiBaseUrl,
    busyDelegationId,
    error,
    onApproveStep,
    onAppendMessage,
    onStop,
  } = props;
  const [draftMessages, setDraftMessages] = useState<Record<string, string>>(
    {},
  );
  const [dismissed, setDismissed] = useState(readDismissedDelegations);
  const listId = useId();
  const visible = delegations.filter(
    item =>
      isVisibleDelegation(item) &&
      (ACTIVE_STATUSES.has(item.status) || !dismissed.includes(item.id)),
  );
  const { expanded, toggle } = usePanelExpanded(visible);
  if (visible.length === 0) return null;
  const isWorking = visible.some(
    item => item.status === 'queued' || item.status === 'running',
  );

  return (
    <section
      className={cx('delegation-chains-panel')}
      aria-label="Background delegations"
      data-testid="delegations-panel"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          <button
            type="button"
            className={cx('delegation-panel-toggle')}
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={toggle}
          >
            <RiArrowRightSLine
              size={16}
              aria-hidden="true"
              className={cx(
                'chat-work-steps-chevron',
                expanded && 'chat-work-steps-chevron-open',
              )}
            />
            {isWorking && (
              <RiLoader4Line
                size={14}
                aria-hidden="true"
                className={cx('delegation-panel-spinner')}
                data-testid="delegations-spinner"
              />
            )}
            Background delegations ({visible.length})
            {!expanded && (
              <span className={cx('delegation-panel-summary')}>
                {statusSummary(visible)}
              </span>
            )}
          </button>
        </h3>
      </div>

      {error && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, error)}
        </div>
      )}

      <ul
        id={listId}
        className={cx('delegation-chain-list')}
        hidden={!expanded}
      >
        {visible.map(item => {
          const isActive = ACTIVE_STATUSES.has(item.status);
          const isBusy = busyDelegationId === item.id;
          const workflowUrl = buildWorkflowUiUrl(workflowUiBaseUrl, item);
          const statusLabel = statusLabelOf(item);
          const messageDraft = draftMessages[item.id] ?? '';

          return (
            <li
              key={item.id}
              className={cx('delegation-chain-item')}
              data-testid={`delegation-item-${item.id}`}
            >
              <div className={cx('delegation-chain-header')}>
                <span className={cx('delegation-chain-goal')}>
                  {item.goal || `Delegation ${item.id}`}
                </span>
                <span className={cx('delegation-chain-state')}>
                  <span
                    className={cx(
                      'delegation-chain-status',
                      item.circuitBreakerTripped
                        ? 'delegation-chain-status-failed'
                        : `delegation-chain-status-${item.status}`,
                    )}
                  >
                    {statusLabel}
                  </span>
                  {!isActive && (
                    <ButtonIcon
                      variant="tertiary"
                      size="small"
                      icon={<RiCloseLine size="1em" />}
                      aria-label={t('delegations.dismiss', {
                        goal: item.goal || item.id,
                      })}
                      onPress={() =>
                        setDismissed(addDismissedDelegation(dismissed, item.id))
                      }
                    />
                  )}
                </span>
              </div>

              <div className={cx('delegation-chain-meta')}>
                <StepLine item={item} />
                {workflowUrl && (
                  <a
                    href={workflowUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={cx('delegation-workflow-link')}
                  >
                    {workflowUrl.startsWith('/')
                      ? 'View workflow'
                      : 'View in Temporal UI'}
                  </a>
                )}
              </div>

              {item.steps && item.steps.length > 1 && (
                <details className={cx('delegation-chain-details')}>
                  <summary>Step progress</summary>
                  <ol className={cx('delegation-progress-list')}>
                    {item.steps.map(step => (
                      <li
                        key={step.id}
                        className={cx(`delegation-progress-${step.status}`)}
                      >
                        {step.title} — {STEP_STATUS_LABELS[step.status]}
                      </li>
                    ))}
                  </ol>
                </details>
              )}

              <details className={cx('delegation-chain-details')}>
                <summary>Details</summary>
                <div className={cx('delegation-chain-meta')}>
                  {item.workspaceId && (
                    <span>Workspace: {item.workspaceId}</span>
                  )}
                  {item.maxTotalTokens !== 0 && (
                    <span>
                      Tokens: {item.usedTokens.toLocaleString()}
                      {!item.hasWorkflowSteps &&
                        `/${formatBudgetLimit(item.maxTotalTokens)}`}
                    </span>
                  )}
                  {item.maxToolCalls !== 0 && (
                    <span>
                      Tool calls: {item.toolCalls}
                      {!item.hasWorkflowSteps &&
                        `/${formatBudgetLimit(item.maxToolCalls)}`}
                    </span>
                  )}
                </div>
              </details>

              {item.endReason && !isActive && (
                <p className={cx('delegation-chain-notice')} role="status">
                  {delegationEndText(t, item.endReason)}
                </p>
              )}

              {item.waitingForApproval && (
                <div
                  className={cx('delegation-approval-box')}
                  data-testid={`delegation-approval-${item.id}`}
                >
                  <div className={cx('delegation-approval-title')}>
                    {t('delegations.stepWaits', {
                      title: item.waitingForApproval.title,
                    })}
                  </div>
                  {item.waitingForApproval.entityRef && (
                    <code className={cx('delegation-tool-chip')}>
                      {item.waitingForApproval.entityRef}
                    </code>
                  )}
                  {item.waitingForApproval.dod && (
                    <div className={cx('delegation-step-dod')}>
                      DoD: {item.waitingForApproval.dod}
                    </div>
                  )}
                  <ApprovalInput approval={item.waitingForApproval} />
                  <div className={cx('delegation-card-expiry')}>
                    Expires {formatTime(item.waitingForApproval.expiresAt)}
                  </div>
                  {onApproveStep && (
                    <div className={cx('delegation-card-actions')}>
                      <Button
                        variant="secondary"
                        size="small"
                        isDisabled={isBusy}
                        onPress={() =>
                          onApproveStep(
                            item.id,
                            item.waitingForApproval!.stepId,
                            'reject',
                            item.waitingForApproval!.inputHash,
                          )
                        }
                      >
                        Reject step
                      </Button>
                      <Button
                        variant="primary"
                        size="small"
                        isDisabled={isBusy}
                        onPress={() =>
                          onApproveStep(
                            item.id,
                            item.waitingForApproval!.stepId,
                            'approve',
                            item.waitingForApproval!.inputHash,
                          )
                        }
                      >
                        Approve step
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <ChildApprovalNotice
                delegation={item}
                workflowUiBaseUrl={workflowUiBaseUrl}
              />

              {isActive && onAppendMessage && (
                <form
                  className={cx('delegation-message-form')}
                  onSubmit={async event => {
                    event.preventDefault();
                    const trimmed = messageDraft.trim();
                    if (!trimmed || isBusy) return;
                    await onAppendMessage(item.id, trimmed);
                    setDraftMessages(prev => ({ ...prev, [item.id]: '' }));
                  }}
                >
                  <input
                    type="text"
                    className={cx('delegation-message-input')}
                    aria-label={`Send follow-up to delegation ${item.id}`}
                    placeholder={t('delegations.followUpHint')}
                    value={messageDraft}
                    disabled={isBusy}
                    onChange={e =>
                      setDraftMessages(prev => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    size="small"
                    isDisabled={isBusy || messageDraft.trim().length === 0}
                  >
                    Send
                  </Button>
                </form>
              )}

              {isActive && (
                <div className={cx('delegation-chain-actions')}>
                  <Button
                    variant="tertiary"
                    size="small"
                    isDisabled={isBusy}
                    onPress={() => onStop(item.id)}
                  >
                    {isBusy ? 'Working…' : 'Stop'}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
