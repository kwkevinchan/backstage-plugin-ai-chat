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

import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { toolErrorText } from '../domain/backendText';
import {
  formatJson,
  hasInvisibleCharacters,
  isCutOutput,
} from '../domain/toolCallText';
import { statusOfCall, type ToolStatus } from '../domain/toolView';
import { aiChatTranslationRef } from '../translation';
import { LinkedText } from './LinkedText';
import { cx } from './styles';

/** What a tool card reads of the call: the props of a tool component of assistant-ui. */
export type ToolCallProps = Pick<
  ToolCallMessagePartProps,
  | 'toolCallId'
  | 'toolName'
  | 'args'
  | 'result'
  | 'isError'
  | 'artifact'
  | 'approval'
  | 'respondToApproval'
>;

const STATUS: Record<
  ToolStatus,
  { label: string; tone: 'success' | 'danger' | 'warning' | 'info' | undefined }
> = {
  waiting: { label: 'Waiting for approval', tone: 'warning' },
  allowed: { label: 'Allowed', tone: 'info' },
  running: { label: 'Running', tone: 'info' },
  done: { label: 'Done', tone: 'success' },
  needs_info: { label: 'More info needed', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  rejected: { label: 'Denied', tone: 'danger' },
  blocked: { label: 'Blocked', tone: 'danger' },
  unknown: { label: 'Result unknown', tone: 'warning' },
  not_run: { label: 'Did not run', tone: undefined },
};

export function StatusBadge({ status }: { status: ToolStatus }) {
  const { label, tone } = STATUS[status];
  return (
    <span className={cx('chat-badge', tone && `chat-tone-${tone}`)}>
      {label}
    </span>
  );
}

/** Tells that the input has characters that look like nothing. */
export function InvisibleWarning({ input }: { input: unknown }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  if (!hasInvisibleCharacters(input)) return null;
  return (
    <div className={cx('chat-warning')} role="alert">
      {t('toolCall.invisibleCharacters')}
    </div>
  );
}

/** The input, and the output or the error, of a call. */
export function ToolCallDetails({ call }: { call: ToolCallProps }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const output = call.isError ? undefined : call.result;
  return (
    <>
      <div>
        <div className={cx('chat-tool-label')}>Input</div>
        <InvisibleWarning input={call.args} />
        <pre className={cx('chat-code')}>{formatJson(call.args)}</pre>
      </div>
      {statusOfCall(call) === 'failed' && (
        <div>
          <div className={cx('chat-tool-label')}>Error</div>
          <pre className={cx('chat-code')}>{toolErrorText(t, call)}</pre>
        </div>
      )}
      {output !== undefined && (
        <div>
          <div className={cx('chat-tool-label')}>
            {isCutOutput(output)
              ? `Output (cut: the first part of ${output.originalLength} characters)`
              : 'Output'}
          </div>
          <pre className={cx('chat-code')}>
            <LinkedText
              text={isCutOutput(output) ? output.text : formatJson(output)}
            />
          </pre>
        </div>
      )}
    </>
  );
}
