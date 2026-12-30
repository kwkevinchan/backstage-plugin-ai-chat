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
import type { Delegations } from '../application/useDelegations';
import { textOf } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { DelegationPlanCard } from './DelegationPlanCard';
import { DelegationsPanel } from './DelegationsPanel';
import { cx } from './styles';

/** The delegations of the session and the plans that wait for the user. */
export function DelegationRegion({
  delegation,
  workflowUiBaseUrl,
}: {
  delegation: Delegations;
  workflowUiBaseUrl?: string;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    delegations,
    drafts,
    busyDelegationId,
    busyDraftId,
    error,
    draftsError,
  } = delegation;
  if (
    delegations.length === 0 &&
    drafts.length === 0 &&
    !error &&
    !draftsError
  ) {
    return null;
  }
  return (
    <div className={cx('delegation-region')}>
      <DelegationsPanel
        delegations={delegations}
        workflowUiBaseUrl={workflowUiBaseUrl}
        busyDelegationId={busyDelegationId}
        error={drafts.length === 0 ? error : undefined}
        onApproveStep={(id, stepId, decision, inputHash) =>
          void delegation.approveStep(id, stepId, decision, inputHash)
        }
        onAppendMessage={(id, msg) => delegation.appendMessage(id, msg)}
        onStop={id => void delegation.stopDelegation(id)}
      />
      {draftsError && (
        <div
          className={cx('delegation-load-error')}
          role="alert"
          data-testid="delegation-drafts-error"
        >
          <span>
            {t('delegations.draftsReadError', {
              error: textOf(t, draftsError),
            })}
          </span>
          <Button
            variant="secondary"
            size="small"
            onPress={() => void delegation.refresh()}
          >
            Retry
          </Button>
        </div>
      )}
      {drafts.map(draft => (
        <DelegationPlanCard
          key={draft.id}
          draft={draft}
          busy={busyDraftId === draft.id}
          error={error}
          onConfirm={id => void delegation.confirmDraft(id)}
          onReject={id => void delegation.rejectDraft(id)}
        />
      ))}
      {delegations.length === 0 && drafts.length === 0 && error && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, error)}
        </div>
      )}
    </div>
  );
}
