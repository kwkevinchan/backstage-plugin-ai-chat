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

import { createContext, useContext } from 'react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { startDelegationAuthorization } from '../application/delegationAuthPopup';
import {
  formatDelegationDraftFailureReason,
  parseAutoApproveDelegationResult,
  parseInformationMissingDelegationResult,
} from '../domain/delegationResult';
import { toolErrorText } from '../domain/backendText';
import { aiChatTranslationRef, type Translate } from '../translation';
import { cx } from './styles';
import { ToolCall, ToolCallViewContext } from './ToolCallCard';

export interface DelegationDraftNoticeProps {
  kind: 'error' | 'information_missing';
  reason?: string;
  missing?: readonly string[];
}

/**
 * Inline notice shown outside collapsed work steps when `propose_delegation`
 * did not create a plan, so the user sees why no confirmation card appeared.
 */
export function DelegationDraftNotice(props: DelegationDraftNoticeProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { kind, reason, missing = [] } = props;
  const isError = kind === 'error';
  return (
    <section
      className={cx(
        'delegation-notice',
        isError ? 'delegation-notice-error' : 'delegation-notice-warning',
      )}
      role={isError ? 'alert' : 'status'}
      data-testid="delegation-draft-notice"
      data-kind={kind}
    >
      <div className={cx('delegation-notice-title')}>
        {isError
          ? t('delegationProposal.noPlan')
          : t('delegationProposal.noPlanMissing')}
      </div>
      {isError ? (
        <p className={cx('delegation-notice-body')}>
          {reason || t('delegationProposal.failed')}
        </p>
      ) : (
        <>
          <p className={cx('delegation-notice-body')}>
            {t('delegationProposal.missing')}
          </p>
          {missing.length > 0 && (
            <ul className={cx('delegation-notice-list')}>
              {missing.map((item, idx) => (
                <li key={`${idx}-${item}`}>{item}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export interface DelegationAutoApproveCardProps {
  goal?: string;
  authorizationUrl: string;
  readOnly?: boolean;
  onAuthorize?: (url: string) => void;
}

/**
 * Action card rendered directly from an auto-approved `propose_delegation`
 * tool result so users can start OAuth authorization with one click instead of
 * relying on the model to transcribe a long authorization URL verbatim.
 */
export function DelegationAutoApproveCard(
  props: DelegationAutoApproveCardProps,
) {
  const {
    goal,
    authorizationUrl,
    readOnly = false,
    onAuthorize = startDelegationAuthorization,
  } = props;

  return (
    <section
      className={cx('delegation-card')}
      aria-label="Auto-approved delegation authorization"
      data-testid="delegation-auto-approve-card"
    >
      <div className={cx('delegation-card-header')}>
        <h3 className={cx('delegation-card-title')}>
          Auto-approved delegation
        </h3>
        <span className={cx('delegation-card-expiry')}>
          Offline authorization required
        </span>
      </div>
      {goal && <p className={cx('delegation-card-goal')}>{goal}</p>}
      <div className={cx('delegation-card-actions')}>
        <Button
          variant="primary"
          size="small"
          isDisabled={readOnly}
          onPress={() => onAuthorize(authorizationUrl)}
        >
          Authorize &amp; start
        </Button>
      </div>
    </section>
  );
}

/**
 * True when a later `propose_delegation` call in the same message or thread
 * succeeded, so earlier failed/information_missing notices are suppressed.
 */
export const ProposeDelegationSupersededContext = createContext<boolean>(false);

function renderProposeDelegationOutcome(
  t: Translate,
  props: ToolCallMessagePartProps,
  readOnly?: boolean,
  superseded?: boolean,
) {
  if (props.isError) {
    if (superseded) return null;
    return (
      <DelegationDraftNotice
        kind="error"
        reason={formatDelegationDraftFailureReason(toolErrorText(t, props))}
      />
    );
  }
  const autoApproved = parseAutoApproveDelegationResult(props.result);
  if (autoApproved) {
    return (
      <DelegationAutoApproveCard
        goal={autoApproved.goal}
        authorizationUrl={autoApproved.authorizationUrl}
        readOnly={readOnly}
      />
    );
  }
  const missingResult = parseInformationMissingDelegationResult(props.result);
  if (missingResult) {
    if (superseded) return null;
    return (
      <DelegationDraftNotice
        kind="information_missing"
        missing={missingResult.missing}
      />
    );
  }
  return null;
}

/**
 * Standalone renderer for `propose_delegation` when rendered outside a
 * collapsible work-steps group.
 */
export function ProposeDelegationToolCall(props: ToolCallMessagePartProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const view = useContext(ToolCallViewContext);
  const superseded = useContext(ProposeDelegationSupersededContext);
  return (
    <>
      <ToolCall {...props} />
      {renderProposeDelegationOutcome(
        t,
        props,
        view.toolResultsReadOnly,
        superseded,
      )}
    </>
  );
}

/**
 * Pinned renderer for `propose_delegation` that keeps the auto-approve
 * authorization button or no-plan notice visible outside collapsed work steps.
 */
export function PinnedProposeDelegationResult(props: ToolCallMessagePartProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const view = useContext(ToolCallViewContext);
  return renderProposeDelegationOutcome(t, props, view.toolResultsReadOnly);
}
