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

import { useCallback, useMemo, useState } from 'react';
import { AssistantRuntimeProvider, ThreadPrimitive } from '@assistant-ui/react';
import { useApiHolder } from '@backstage/core-plugin-api';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatToolResultsApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import type { ChatExpiredSession } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useSessionRuntime } from '../adapters/assistantUi/sessionRuntime';
import { describeError } from '../application/describeError';
import { itemsToMessages } from '../domain/itemsToMessages';
import { decisionsOf } from '../domain/sessionState';
import { runUsageByMessage } from '../domain/runUsage';
import { textOf, type UiText } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { AttachmentLoaderContext } from './Attachments';
import { MessageList } from './MessageList';
import { formatTime } from './formatTime';
import { cx } from './styles';

/** The bytes of the images are not kept with an expired session. */
const noImage = () =>
  Promise.reject(new Error('The images of an expired session are not kept.'));

const notSent = async () => false;

export interface ExpiredSessionViewProps {
  expired: ChatExpiredSession;
  /** Copies the session into a new session of the user (SE-07). */
  onFork(): Promise<void>;
}

/**
 * An expired session, read-only, with the message list and the banner of a
 * shared session (SE-07). Nothing can be sent; "Copy to my sessions" makes a
 * new session to go on with. An image shows as no longer there.
 */
export function ExpiredSessionView({
  expired,
  onFork,
}: ExpiredSessionViewProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const messages = useMemo(
    () => itemsToMessages({ items: expired.items, awaitingDecision: [] }),
    [expired.items],
  );
  const decisions = useMemo(() => decisionsOf(expired.items), [expired.items]);
  const runUsage = useMemo(
    () => runUsageByMessage(expired.runs),
    [expired.runs],
  );
  const runtime = useSessionRuntime({
    messages,
    isRunning: false,
    isSendDisabled: true,
    onSend: notSent,
  });
  const toolResults = useApiHolder().get(aiChatToolResultsApiRef);
  const [forking, setForking] = useState(false);
  const [error, setError] = useState<UiText>();

  const fork = useCallback(async () => {
    setForking(true);
    setError(undefined);
    try {
      await onFork();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setForking(false);
    }
  }, [onFork]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <AttachmentLoaderContext.Provider value={noImage}>
        <ThreadPrimitive.Root className={cx('chat-main')}>
          <div
            className={cx('share-readonly-banner')}
            role="status"
            aria-label="Expired conversation"
          >
            <span>
              {t('shareBanner.expired', {
                time: formatTime(expired.expiredAt),
              })}
            </span>
            <Button
              variant="secondary"
              size="small"
              isDisabled={forking}
              onPress={fork}
            >
              {forking ? 'Copying…' : 'Copy to my sessions'}
            </Button>
          </div>
          {error && (
            <div className={cx('chat-error')} role="alert">
              {textOf(t, error)}
            </div>
          )}
          <MessageList
            busy={false}
            disabled
            decisions={decisions}
            toolResults={toolResults}
            toolResultsReadOnly
            runUsage={runUsage}
          />
        </ThreadPrimitive.Root>
      </AttachmentLoaderContext.Provider>
    </AssistantRuntimeProvider>
  );
}
