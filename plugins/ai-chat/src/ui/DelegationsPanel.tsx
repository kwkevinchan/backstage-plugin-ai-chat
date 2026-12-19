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
  ChatDelegationStatus,
  ChatDelegationSummary,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

export interface DelegationsPanelProps {
  chains: ChatDelegationSummary[];
  stoppingChainId?: string;
  error?: string;
  onStop(chainId: string): void;
  onOpenSubSession?(sessionId: string): void;
}

const STATUS_LABELS: Record<ChatDelegationStatus, string> = {
  active: 'Running',
  reporting: 'Reporting',
  queued: 'Queued',
  tripped: 'Circuit breaker tripped',
  completed: 'Completed',
  cancelled: 'Stopped',
  expired: 'Expired',
  failed: 'Failed',
};

const AUTH_END_REASONS = new Set([
  'renewal_failed',
  'grant_expired',
  'invalidated',
]);

function isVisibleChain(chain: ChatDelegationSummary): boolean {
  return (
    chain.status === 'active' ||
    chain.status === 'reporting' ||
    chain.status === 'queued' ||
    chain.status === 'tripped' ||
    chain.status === 'expired' ||
    chain.status === 'failed'
  );
}

/**
 * Panel displaying active, queued, and notable terminal delegation chains for
 * a main session. Supports viewing sub-sessions and stopping running or queued
 * chains.
 */
export function DelegationsPanel(props: DelegationsPanelProps) {
  const { chains, stoppingChainId, error, onStop, onOpenSubSession } = props;
  const visible = chains.filter(isVisibleChain);
  if (visible.length === 0) return null;

  return (
    <section
      className={cx('delegation-chains-panel')}
      aria-label="Background delegations"
      data-testid="delegations-panel"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          Background delegations ({visible.length})
        </h3>
      </div>

      {error && (
        <div className={cx('chat-error')} role="alert">
          {error}
        </div>
      )}

      <ul className={cx('delegation-chain-list')}>
        {visible.map(chain => {
          const isRunning =
            chain.status === 'active' || chain.status === 'reporting';
          const isQueued = chain.status === 'queued';
          const isQueuedExpired =
            chain.status === 'expired' && chain.endReason === 'queued_expired';
          const canStop = isRunning || isQueued;
          const isStopping = stoppingChainId === chain.chainId;
          const isAuthExpired =
            (chain.status === 'expired' || chain.status === 'failed') &&
            chain.endReason !== undefined &&
            AUTH_END_REASONS.has(chain.endReason);
          let statusLabel = STATUS_LABELS[chain.status];
          if (isQueued) {
            statusLabel = `Queued (${chain.queuedAheadCount ?? 0} ahead)`;
          } else if (isQueuedExpired) {
            statusLabel = 'Queued expired';
          }

          return (
            <li
              key={chain.chainId}
              className={cx('delegation-chain-item')}
              data-testid={`delegation-chain-item-${chain.chainId}`}
            >
              <div className={cx('delegation-chain-header')}>
                <span className={cx('delegation-chain-goal')}>
                  {chain.goal ?? `Delegation ${chain.chainId}`}
                </span>
                <span
                  className={cx(
                    'delegation-chain-status',
                    `delegation-chain-status-${chain.status}`,
                  )}
                >
                  {statusLabel}
                </span>
              </div>

              <div className={cx('delegation-chain-meta')}>
                <span>
                  Step {chain.usedSteps}/{chain.maxSteps}
                </span>
                {chain.useCase === 'proactive_report' && (
                  <span>Proactive report</span>
                )}
              </div>

              {isQueuedExpired && (
                <p className={cx('delegation-chain-notice')} role="status">
                  Queued delegation expired before starting.
                </p>
              )}

              {isAuthExpired && (
                <p className={cx('delegation-chain-notice')} role="status">
                  Delegation stopped because authorization expired (
                  {chain.endReason}).
                </p>
              )}

              {chain.status === 'tripped' &&
                chain.unexecutedSteps &&
                chain.unexecutedSteps.length > 0 && (
                  <div className={cx('delegation-chain-unexecuted')}>
                    <span>Unexecuted steps:</span>
                    <ul>
                      {chain.unexecutedSteps.map(step => (
                        <li key={step.id}>
                          {step.title} (DoD: {step.dod})
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              {(chain.childSessionId || canStop) && (
                <div className={cx('delegation-chain-actions')}>
                  {chain.childSessionId && onOpenSubSession && (
                    <Button
                      variant="secondary"
                      size="small"
                      onPress={() => onOpenSubSession(chain.childSessionId!)}
                    >
                      View sub-session
                    </Button>
                  )}
                  {canStop && (
                    <Button
                      variant="tertiary"
                      size="small"
                      isDisabled={isStopping}
                      onPress={() => onStop(chain.chainId)}
                    >
                      {isStopping ? 'Stopping…' : 'Stop'}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
