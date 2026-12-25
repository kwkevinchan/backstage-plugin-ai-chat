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
import { isHttpUrl } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';
import { ToolCall, ToolCallViewContext } from './ToolCallCard';

/** Built-in tool name used when proposing an external delegation. */
export const PROPOSE_DELEGATION_TOOL = 'propose_delegation';

export interface AutoApproveDelegationResult {
  goal?: string;
  authorizationUrl: string;
}

export interface InformationMissingDelegationResult {
  missing: string[];
}

const MODEL_INSTRUCTION_SUFFIX_RE =
  /\s*No confirmation card was created and nothing runs\. Do not tell the user to review a confirmation card\.?$/i;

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

/**
 * Extracts the missing-information list when `propose_delegation` stopped
 * without creating a plan because required details were missing.
 */
export function parseInformationMissingDelegationResult(
  result: unknown,
): InformationMissingDelegationResult | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return undefined;
  }
  const record = result as Record<string, unknown>;
  if (record.mode !== 'information_missing') {
    return undefined;
  }
  const missing = Array.isArray(record.missing)
    ? record.missing
        .filter((item): item is string => typeof item === 'string')
        .map(item => item.trim())
        .filter(Boolean)
    : [];
  return { missing };
}

/**
 * Returns true when a `propose_delegation` tool call created a plan
 * (`awaiting_confirm` or `auto_approved`).
 */
export function isSuccessfulProposeDelegationPart(part: {
  isError?: boolean;
  result?: unknown;
}): boolean {
  if (part.isError) return false;
  if (
    typeof part.result !== 'object' ||
    part.result === null ||
    Array.isArray(part.result)
  ) {
    return false;
  }
  const mode = (part.result as Record<string, unknown>).mode;
  return mode === 'awaiting_confirm' || mode === 'auto_approved';
}

/** Formats a failed `propose_delegation` error string for display to the user. */
export function formatDelegationDraftFailureReason(result: unknown): string {
  let raw = '';
  if (typeof result === 'string') {
    raw = result.trim();
  } else if (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as Record<string, unknown>).message === 'string'
  ) {
    raw = String((result as Record<string, unknown>).message).trim();
  }
  const cleaned = raw.replace(MODEL_INSTRUCTION_SUFFIX_RE, '').trim();
  return cleaned || 'Could not propose a delegation.';
}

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
          ? 'No delegation plan was created'
          : 'No delegation plan was created — more information needed'}
      </div>
      {isError ? (
        <p className={cx('delegation-notice-body')}>
          {reason || 'Could not propose a delegation.'}
        </p>
      ) : (
        <>
          <p className={cx('delegation-notice-body')}>
            Provide the missing details below so a plan can be drafted:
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
 * True when a later `propose_delegation` call in the same message or thread
 * succeeded, so earlier failed/information_missing notices are suppressed.
 */
export const ProposeDelegationSupersededContext = createContext<boolean>(false);

function renderProposeDelegationOutcome(
  props: ToolCallMessagePartProps,
  readOnly?: boolean,
  superseded?: boolean,
) {
  if (props.isError) {
    if (superseded) return null;
    return (
      <DelegationDraftNotice
        kind="error"
        reason={formatDelegationDraftFailureReason(props.result)}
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
  const view = useContext(ToolCallViewContext);
  const superseded = useContext(ProposeDelegationSupersededContext);
  return (
    <>
      <ToolCall {...props} />
      {renderProposeDelegationOutcome(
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
  const view = useContext(ToolCallViewContext);
  return renderProposeDelegationOutcome(props, view.toolResultsReadOnly);
}
