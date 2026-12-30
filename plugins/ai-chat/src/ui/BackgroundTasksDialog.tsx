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

import { useEffect, useId } from 'react';
import { Button, ButtonIcon } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiCloseLine,
  RiRefreshLine,
  RiTaskLine,
  RiAlertLine,
} from '@remixicon/react';
import {
  isHttpUrl,
  stripStackTrace,
  type BackgroundTaskItem,
  type BackgroundTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  backgroundTaskKey,
  type BackgroundTaskFilter,
  type BackgroundTasksState,
} from '../application/useBackgroundTasks';
import { aiChatTranslationRef } from '../translation';
import { textOf } from '../domain/uiText';
import { buildWorkflowUiUrl, ChildApprovalNotice } from './DelegationsPanel';
import { formatDuration, formatTime } from './formatTime';
import { isUnhandledEscape } from './overlays';
import { ApprovalInput } from './ApprovalInput';
import { cx } from './styles';

const STATUS_LABELS: Record<BackgroundTaskStatus, string> = {
  pending_confirm: 'Pending confirm',
  running: 'Running',
  waiting_approval: 'Waiting approval',
  completed: 'Completed',
  failed: 'Failed',
  stopped: 'Stopped',
};

const FILTERS: ReadonlyArray<[BackgroundTaskFilter, string]> = [
  ['all', 'All'],
  ...(Object.entries(STATUS_LABELS) as [BackgroundTaskStatus, string][]),
];

export interface BackgroundTasksDialogProps {
  tasks: BackgroundTasksState;
  workflowUiBaseUrl?: string;
  tokenExchangeEnabled?: boolean;
  onOpenSession(sessionId: string): void;
}

/** Where the task is: the step of a delegation, or what an async task says. */
function Progress({ item }: { item: BackgroundTaskItem }) {
  if (item.kind === 'delegation') {
    const { delegation } = item;
    const { currentStep } = delegation;
    if (currentStep) {
      const index = delegation.steps?.findIndex(
        step => step.id === currentStep.id,
      );
      const position =
        index !== undefined && index >= 0 ? index : delegation.currentStepIndex;
      return (
        <span>
          Step {position + 1}/{delegation.totalSteps} · {currentStep.title}
        </span>
      );
    }
    return (
      <span>
        Steps {delegation.completedSteps}/{delegation.totalSteps}
      </span>
    );
  }
  if (item.kind === 'async_task') {
    const { asyncTask } = item;
    const text =
      item.status === 'failed' && asyncTask.error
        ? stripStackTrace(asyncTask.error)
        : asyncTask.summary ?? asyncTask.progress?.current;
    return text ? <span>{text}</span> : null;
  }
  return (
    <span>
      {item.draft.plan.steps.length}{' '}
      {item.draft.plan.steps.length === 1 ? 'step' : 'steps'}
    </span>
  );
}

function workflowLinkOf(
  item: BackgroundTaskItem,
  workflowUiBaseUrl: string | undefined,
): { href: string; label: string } | undefined {
  if (item.kind === 'delegation') {
    const href = buildWorkflowUiUrl(workflowUiBaseUrl, item.delegation);
    if (!href) return undefined;
    return {
      href,
      label: href.startsWith('/') ? 'View workflow' : 'View in Temporal UI',
    };
  }
  if (item.kind === 'async_task') {
    const href = item.asyncTask.detailUrl;
    return href && isHttpUrl(href)
      ? { href, label: 'Open details' }
      : undefined;
  }
  return undefined;
}

function Actions({
  item,
  tasks,
  workflowUiBaseUrl,
  tokenExchangeEnabled,
}: {
  item: BackgroundTaskItem;
  tasks: BackgroundTasksState;
  workflowUiBaseUrl?: string;
  tokenExchangeEnabled?: boolean;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const busy = tasks.busyKey !== undefined;
  if (item.kind === 'delegation_draft') {
    return (
      <div className={cx('delegation-card-actions')}>
        <Button
          variant="secondary"
          size="small"
          isDisabled={busy}
          onPress={() => void tasks.discard(item)}
        >
          Discard
        </Button>
        <Button
          variant="primary"
          size="small"
          isDisabled={busy}
          onPress={() => void tasks.authorize(item)}
        >
          Authorize &amp; start
        </Button>
      </div>
    );
  }
  if (item.kind === 'delegation') {
    const approval = item.delegation.waitingForApproval;
    if (item.status === 'waiting_approval' && approval) {
      return (
        <div className={cx('delegation-approval-box')}>
          <div className={cx('delegation-approval-title')}>
            {t('backgroundTasks.stepWaits', { title: approval.title })}
          </div>
          {approval.entityRef && (
            <code className={cx('delegation-tool-chip')}>
              {approval.entityRef}
            </code>
          )}
          {approval.dod && (
            <div className={cx('delegation-step-dod')}>DoD: {approval.dod}</div>
          )}
          <ApprovalInput approval={approval} />
          <div className={cx('delegation-card-expiry')}>
            Expires {formatTime(approval.expiresAt)}
          </div>
          <div className={cx('delegation-card-actions')}>
            <Button
              variant="secondary"
              size="small"
              isDisabled={busy}
              onPress={() => void tasks.decideStep(item, 'reject')}
            >
              Reject step
            </Button>
            <Button
              variant="primary"
              size="small"
              isDisabled={busy}
              onPress={() => void tasks.decideStep(item, 'approve')}
            >
              Approve step
            </Button>
          </div>
        </div>
      );
    }
    const waitsForChild = Boolean(item.delegation.waitingForChildApproval);
    if (item.status !== 'running' && !waitsForChild) return null;
    return (
      <>
        <ChildApprovalNotice
          delegation={item.delegation}
          workflowUiBaseUrl={workflowUiBaseUrl}
        />
        <div className={cx('delegation-chain-actions')}>
          <Button
            variant="tertiary"
            size="small"
            isDisabled={busy}
            onPress={() => void tasks.stop(item)}
          >
            Stop
          </Button>
        </div>
      </>
    );
  }
  const reauth = tokenExchangeEnabled && item.asyncTask.reauthRequired === true;
  if (
    item.status !== 'running' &&
    item.status !== 'waiting_approval' &&
    !reauth
  ) {
    return null;
  }
  return (
    <div className={cx('delegation-chain-actions')}>
      <Button
        variant="tertiary"
        size="small"
        isDisabled={busy}
        onPress={() => void tasks.refreshTask(item)}
      >
        Refresh
      </Button>
      {reauth && (
        <Button
          variant="primary"
          size="small"
          isDisabled={busy}
          onPress={() => void tasks.reauthTask(item)}
        >
          Re-authenticate
        </Button>
      )}
    </div>
  );
}

/** Modal panel of the background tasks of the user in all conversations. */
export function BackgroundTasksDialog(props: BackgroundTasksDialogProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { tasks, workflowUiBaseUrl, tokenExchangeEnabled, onOpenSession } =
    props;
  const { close, filter, list, loading, error } = tasks;
  const titleId = useId();
  const items = list?.items ?? [];

  // Taken in the capture phase, so that the side panel that holds the view
  // does not close on the same key.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledEscape(event)) return;
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close]);

  return (
    <div
      className={cx('chat-memories-backdrop')}
      data-testid="background-tasks-backdrop"
      role="presentation"
      onClick={event => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className={cx('chat-memories-dialog', 'chat-background-dialog')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-background-tasks-dialog="true"
      >
        <div className={cx('chat-memories-header')}>
          <div className={cx('chat-memories-header-title')}>
            <span
              className={cx('chat-memories-header-icon')}
              aria-hidden="true"
            >
              <RiTaskLine size="1.15em" />
            </span>
            <div>
              <h2 id={titleId} className={cx('chat-memories-title')}>
                Background tasks
              </h2>
              <p className={cx('chat-memories-subtitle')}>
                {t('backgroundTasks.description')}
              </p>
            </div>
          </div>
          <div className={cx('chat-memories-header-actions')}>
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiRefreshLine size="1em" />}
              aria-label="Refresh background tasks"
              onPress={() => void tasks.refresh()}
            />
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiCloseLine size="1em" />}
              aria-label="Close background tasks"
              onPress={close}
            />
          </div>
        </div>

        <div className={cx('chat-memories-body')}>
          <div
            className={cx('chat-memories-tabs', 'chat-background-tabs')}
            role="tablist"
            aria-label="Filter by status"
          >
            {FILTERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={cx(
                  'chat-memories-tab',
                  filter === id && 'chat-memories-tab-selected',
                )}
                onClick={() => tasks.setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {error && (
            <div className={cx('chat-error')} role="alert">
              {textOf(t, error)}
            </div>
          )}

          {items.length === 0 ? (
            <p className={cx('chat-memories-empty')}>
              {loading ? 'Loading…' : t('backgroundTasks.empty')}
            </p>
          ) : (
            <ul className={cx('delegation-chain-list')}>
              {items.map(item => {
                const link = workflowLinkOf(item, workflowUiBaseUrl);
                const needsUser =
                  item.status === 'pending_confirm' ||
                  item.status === 'waiting_approval';
                return (
                  <li
                    key={backgroundTaskKey(item)}
                    className={cx('delegation-chain-item')}
                    data-testid={`background-task-${item.id}`}
                  >
                    <div className={cx('delegation-chain-header')}>
                      <span className={cx('chat-background-heading')}>
                        <span className={cx('chat-background-kind')}>
                          {item.kind === 'async_task'
                            ? 'Async task'
                            : 'Delegation'}
                        </span>
                        <span className={cx('delegation-chain-goal')}>
                          {item.title}
                        </span>
                      </span>
                      <span
                        className={cx(
                          'delegation-chain-status',
                          `chat-background-status-${item.status}`,
                        )}
                      >
                        {needsUser && (
                          <RiAlertLine size="1em" aria-hidden="true" />
                        )}{' '}
                        {STATUS_LABELS[item.status]}
                      </span>
                    </div>
                    <div className={cx('delegation-chain-meta')}>
                      <Progress item={item} />
                      <span title={formatTime(item.createdAt)}>
                        {formatDuration(item.elapsedMs)}
                      </span>
                      <button
                        type="button"
                        className={cx('chat-background-session')}
                        onClick={() => {
                          close();
                          onOpenSession(item.sessionId);
                        }}
                      >
                        {item.sessionTitle ?? 'Open conversation'}
                      </button>
                      {link && (
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noreferrer"
                          className={cx('delegation-workflow-link')}
                        >
                          {link.label}
                        </a>
                      )}
                    </div>
                    <Actions
                      item={item}
                      tasks={tasks}
                      workflowUiBaseUrl={workflowUiBaseUrl}
                      tokenExchangeEnabled={tokenExchangeEnabled}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
