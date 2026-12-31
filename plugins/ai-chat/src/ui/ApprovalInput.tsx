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

import type { DelegationPendingApproval } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

/** What a step that waits for approval will run with, and who added it. */
export function ApprovalInput({
  approval,
}: {
  approval: DelegationPendingApproval;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { repo, baseBranch, publishPr, prTitle } = approval;
  // Field names as on the confirmation card of the plan.
  const target = Object.entries({
    repo,
    baseBranch,
    publishPr: publishPr ? 'true' : undefined,
    prTitle,
  }).filter((field): field is [string, string] => Boolean(field[1]));
  return (
    <>
      {approval.selfAdded && (
        <div className={cx('delegation-step-added')} role="note">
          {t('delegations.addedByAgent')}
        </div>
      )}
      {target.length > 0 && (
        <dl
          className={cx('delegation-step-fields')}
          aria-label="Agent step target"
        >
          {target.map(([name, value]) => (
            <div key={name} className={cx('delegation-step-field')}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {approval.input !== undefined && (
        <pre className={cx('delegation-step-input')}>
          Input: {JSON.stringify(approval.input, null, 2)}
        </pre>
      )}
    </>
  );
}
