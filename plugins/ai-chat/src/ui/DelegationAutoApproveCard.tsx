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

import { useContext } from 'react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import { isHttpUrl } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';
import { ToolCall, ToolCallViewContext } from './ToolCallCard';

/** Built-in tool name used when proposing an external delegation. */
export const PROPOSE_DELEGATION_TOOL = 'propose_delegation';

export interface AutoApproveDelegationResult {
  goal?: string;
  authorizationUrl: string;
}

/**
 * Extracts a safe OAuth authorization URL from an auto-approved
 * `propose_delegation` tool output. Returns `undefined` for non-auto-approved
 * outputs or non-http(s) URLs.
 */
export function parseAutoApproveDelegationResult(
  result: unknown,
): AutoApproveDelegationResult | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return undefined;
  }
  const record = result as Record<string, unknown>;
  if (record.mode !== 'auto_approved') {
    return undefined;
  }
  if (
    typeof record.authorizationUrl !== 'string' ||
    !isHttpUrl(record.authorizationUrl)
  ) {
    return undefined;
  }
  const goal =
    typeof record.goal === 'string' && record.goal.trim().length > 0
      ? record.goal.trim()
      : undefined;
  return {
    authorizationUrl: record.authorizationUrl,
    ...(goal ? { goal } : {}),
  };
}

export interface DelegationAutoApproveCardProps {
  goal?: string;
  authorizationUrl: string;
  readOnly?: boolean;
  onAuthorize?: (url: string) => void;
}

function defaultNavigate(url: string): void {
  if (typeof window !== 'undefined') {
    window.location.assign(url);
  }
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
    onAuthorize = defaultNavigate,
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
 * Standalone renderer for `propose_delegation` when rendered outside a
 * collapsible work-steps group.
 */
export function ProposeDelegationToolCall(props: ToolCallMessagePartProps) {
  const view = useContext(ToolCallViewContext);
  const parsed = props.isError
    ? undefined
    : parseAutoApproveDelegationResult(props.result);
  return (
    <>
      <ToolCall {...props} />
      {parsed && (
        <DelegationAutoApproveCard
          goal={parsed.goal}
          authorizationUrl={parsed.authorizationUrl}
          readOnly={view.toolResultsReadOnly}
        />
      )}
    </>
  );
}

/**
 * Pinned renderer for `propose_delegation` that keeps the auto-approve
 * authorization button visible outside collapsed work steps.
 */
export function PinnedProposeDelegationResult(props: ToolCallMessagePartProps) {
  const view = useContext(ToolCallViewContext);
  const parsed = props.isError
    ? undefined
    : parseAutoApproveDelegationResult(props.result);
  if (!parsed) return null;
  return (
    <DelegationAutoApproveCard
      goal={parsed.goal}
      authorizationUrl={parsed.authorizationUrl}
      readOnly={view.toolResultsReadOnly}
    />
  );
}
