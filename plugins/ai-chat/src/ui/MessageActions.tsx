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
import {
  RiCheckLine,
  RiFileCopyLine,
  RiGitBranchLine,
  RiRefreshLine,
} from '@remixicon/react';
import { useCopyToClipboard } from '../application/useCopyToClipboard';
import { cx } from './styles';

export const ForkActionContext = createContext<{
  onFork?: (upToSeq: number) => void;
  forking: boolean;
}>({ forking: false });

/** The buttons under a message: copy, fork from here, and retry. */
export function MessageActions({
  text,
  seq,
  align,
  onRetry,
}: {
  text?: string;
  seq?: number;
  align: 'start' | 'end';
  onRetry?: () => void;
}) {
  const { copied, copy } = useCopyToClipboard();
  const { onFork, forking } = useContext(ForkActionContext);
  const canCopy = Boolean(text);
  const canFork = Boolean(onFork && typeof seq === 'number');
  const canRetry = Boolean(onRetry);
  if (!canCopy && !canFork && !canRetry) return null;
  return (
    <div
      className={cx(
        'chat-message-actions',
        align === 'end'
          ? 'chat-message-actions-user'
          : 'chat-message-actions-assistant',
      )}
    >
      {canCopy && text && (
        <>
          <button
            type="button"
            className={cx(
              'chat-copy-button',
              copied && 'chat-copy-button-copied',
            )}
            aria-label={copied ? 'Copied' : 'Copy message'}
            onClick={() => void copy(text)}
          >
            {copied ? (
              <RiCheckLine size="1em" aria-hidden="true" />
            ) : (
              <RiFileCopyLine size="1em" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <span className={cx('chat-sr-only')} role="status" aria-live="polite">
            {copied ? 'Copied' : ''}
          </span>
        </>
      )}
      {canFork && onFork && typeof seq === 'number' && (
        <button
          type="button"
          className={cx('chat-copy-button')}
          aria-label="Fork from here"
          disabled={forking}
          onClick={() => onFork(seq)}
        >
          <RiGitBranchLine size="1em" aria-hidden="true" />
          <span>Fork from here</span>
        </button>
      )}
      {canRetry && onRetry && (
        <button
          type="button"
          className={cx('chat-copy-button')}
          aria-label="Retry"
          onClick={onRetry}
        >
          <RiRefreshLine size="1em" aria-hidden="true" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}
