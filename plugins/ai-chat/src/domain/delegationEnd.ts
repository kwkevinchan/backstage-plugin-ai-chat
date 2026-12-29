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

import type { Translate } from '../translation';

/** Why a delegation ended, by the code that the workflow or the backend sends. */
const DELEGATION_END_TEXT = new Map<string, (t: Translate) => string>([
  ['token_budget_exceeded', t => t('delegationEnd.tokenBudgetExceeded')],
  ['tool_call_budget_exceeded', t => t('delegationEnd.toolCallBudgetExceeded')],
  ['execution_timeout', t => t('delegationEnd.executionTimeout')],
  ['plan_expired', t => t('delegationEnd.planExpired')],
  ['approval_timeout', t => t('delegationEnd.approvalTimeout')],
  ['circuit_breaker', t => t('delegationEnd.circuitBreaker')],
  ['step_failed', t => t('delegationEnd.stepFailed')],
  ['workspace_lost', t => t('delegationEnd.workspaceLost')],
  ['workflow_cancelled', t => t('delegationEnd.workflowCancelled')],
  ['stopped_by_user', t => t('delegationEnd.stoppedByUser')],
  ['workflow_not_found', t => t('delegationEnd.workflowNotFound')],
  [
    'workflow_closed_without_result',
    t => t('delegationEnd.workflowClosedWithoutResult'),
  ],
  [
    'workflow_ended_without_result',
    t => t('delegationEnd.workflowEndedWithoutResult'),
  ],
]);

/**
 * Why a delegation ended. A reason without a known code, such as one that the
 * user wrote or the text of an error, is shown as it is.
 */
export function delegationEndText(t: Translate, endReason: string): string {
  return DELEGATION_END_TEXT.get(endReason)?.(t) ?? endReason;
}
