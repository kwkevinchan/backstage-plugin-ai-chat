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
import type {
  DelegationPendingAction,
  DelegationPendingActionReason,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

export interface DelegationPendingActionsPanelProps {
  actions: DelegationPendingAction[];
  busyActionId?: string;
  bulkBusy?: boolean;
  error?: string;
  onApprove(actionId: string): void;
  onReject(actionId: string): void;
  onApproveAll(): void;
  onRejectAll(): void;
}

const REASON_LABELS: Record<DelegationPendingActionReason, string> = {
  out_of_plan: 'Outside approved plan',
  ask_not_direct_write: 'Requires manual approval',
  unrelated_to_dod: 'Not linked to plan step',
  circuit_breaker_tripped: 'Queued when circuit breaker tripped',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/**
 * Panel displaying delegated-run tool calls queued for owner approval.
 * Supports single approval/rejection and bulk approve-all / reject-all.
 */
export function DelegationPendingActionsPanel(
  props: DelegationPendingActionsPanelProps,
) {
  const {
    actions,
    busyActionId,
    bulkBusy = false,
    error,
    onApprove,
    onReject,
    onApproveAll,
    onRejectAll,
  } = props;

  if (actions.length === 0) return null;

  const pendingActions = actions.filter(a => a.status === 'pending');

  return (
    <section
      className={cx('delegation-pending-panel')}
      aria-label="Pending actions awaiting approval"
      data-testid="delegation-pending-actions-panel"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          Pending actions ({pendingActions.length} waiting)
        </h3>
        {pendingActions.length > 0 && (
          <div className={cx('delegation-bulk-actions')}>
            <Button
              variant="secondary"
              size="small"
              isDisabled={bulkBusy || Boolean(busyActionId)}
              onPress={onRejectAll}
            >
              Reject all
            </Button>
            <Button
              variant="primary"
              size="small"
              isDisabled={bulkBusy || Boolean(busyActionId)}
              onPress={onApproveAll}
            >
              {bulkBusy ? 'Running…' : 'Approve all'}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className={cx('chat-error')} role="alert">
          {error}
        </div>
      )}

      <ul className={cx('delegation-pending-list')}>
        {actions.map(action => {
          const isPending = action.status === 'pending';
          const isBusy = bulkBusy || busyActionId === action.id;
          return (
            <li
              key={action.id}
              className={cx('delegation-pending-item')}
              data-testid={`delegation-pending-item-${action.id}`}
            >
              <div className={cx('delegation-pending-item-header')}>
                <code className={cx('delegation-tool-chip')}>
                  {action.toolId}
                </code>
                <span className={cx('delegation-reason-badge')}>
                  {REASON_LABELS[action.reason] ?? action.reason}
                </span>
                <span className={cx('delegation-status-badge')}>
                  {action.status}
                  {action.resultStatus ? ` (${action.resultStatus})` : ''}
                </span>
                <span className={cx('delegation-card-expiry')}>
                  Expires {formatTime(action.expiresAt)}
                </span>
              </div>

              <details className={cx('delegation-pending-details')}>
                <summary>Tool arguments</summary>
                <pre className={cx('delegation-pending-json')}>
                  {JSON.stringify(action.input, null, 2)}
                </pre>
              </details>

              {action.resultSummary && (
                <details className={cx('delegation-pending-details')}>
                  <summary>Execution result</summary>
                  <pre className={cx('delegation-pending-json')}>
                    {JSON.stringify(action.resultSummary, null, 2)}
                  </pre>
                </details>
              )}

              {isPending && (
                <div className={cx('delegation-card-actions')}>
                  <Button
                    variant="secondary"
                    size="small"
                    isDisabled={isBusy}
                    onPress={() => onReject(action.id)}
                  >
                    Reject
                  </Button>
                  <Button
                    variant="primary"
                    size="small"
                    isDisabled={isBusy}
                    onPress={() => onApprove(action.id)}
                  >
                    {isBusy ? 'Running…' : 'Approve & run'}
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
