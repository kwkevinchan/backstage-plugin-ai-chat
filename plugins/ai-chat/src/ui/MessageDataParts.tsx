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
import { useAuiState, type DataMessagePartProps } from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type {
  ChatInsertedData,
  ChatPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { chatAttachmentsOf } from '../adapters/assistantUi/attachmentAdapter';
import { UPDATE_PLAN_TOOL } from '../domain/plan';
import { referenceInputOf, type ShownReference } from '../domain/references';
import type {
  ChatPreviousAnswerData,
  ChatSummaryData,
  ChatUnreadData,
  OutgoingMessage,
} from '../domain/types';
import { aiChatTranslationRef } from '../translation';
import { ChatImages } from './Attachments';
import { MessageActions } from './MessageActions';
import { PlanList } from './PlanCard';
import { MessageReferences } from './SendContents';
import { cx } from './styles';
import { SummaryBlock } from './SummaryBlock';

export const SendTextAgainContext = createContext<
  ((message: OutgoingMessage) => void) | undefined
>(undefined);

const NO_REFERENCES: ShownReference[] = [];

/** The references of the message, as `toThreadMessage` keeps them. */
export function useMessageReferences(): ShownReference[] {
  return useAuiState(
    s =>
      (s.message.metadata?.custom?.references as
        | ShownReference[]
        | undefined) ?? NO_REFERENCES,
  );
}

/** A message that the user added to the run, shown where the model read it. */
function Inserted({ data }: DataMessagePartProps<ChatInsertedData>) {
  return (
    <>
      {data.references && data.references.length > 0 && (
        <MessageReferences references={data.references} />
      )}
      {data.text && (
        <div className={cx('chat-message', 'chat-message-user')}>
          {data.text}
        </div>
      )}
      <ChatImages
        attachments={data.attachments ?? []}
        className="chat-message-images"
      />
      <MessageActions text={data.text} seq={data.seq} align="end" />
    </>
  );
}

/** An inserted message that the run ended without reading, and its button. */
function Unread({ data }: DataMessagePartProps<ChatUnreadData>) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const onSendTextAgain = useContext(SendTextAgainContext);
  const text = useAuiState(s => {
    const part = s.message.parts.find(p => p.type === 'text');
    return part?.type === 'text' ? part.text : undefined;
  });
  const attachments = useAuiState(s => s.message.attachments);
  const references = useMessageReferences();
  return (
    <div className={cx('chat-unread')} role="status">
      {t('conversation.unread')}
      {data.sendAgain && onSendTextAgain && text !== undefined && (
        <>
          {' '}
          <Button
            size="small"
            variant="tertiary"
            onPress={() => {
              const images = chatAttachmentsOf(attachments);
              const refs = references.map(referenceInputOf);
              onSendTextAgain({
                text,
                ...(images.length > 0 ? { attachments: images } : {}),
                ...(refs.length > 0 ? { references: refs } : {}),
              });
            }}
          >
            Send this message again
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * Renders a `data-plan` part when no `update_plan` tool call is present in the
 * message (for example, in a copied session where tool calls are omitted).
 */
function PlanData({ data: plan }: DataMessagePartProps<ChatPlan>) {
  const hasPlanToolCall = useAuiState(s =>
    s.message.parts.some(
      p => p.type === 'tool-call' && p.toolName === UPDATE_PLAN_TOOL,
    ),
  );
  if (hasPlanToolCall) return null;
  return <PlanList plan={plan} />;
}

function Summary({ data: summary }: DataMessagePartProps<ChatSummaryData>) {
  return <SummaryBlock data={summary} />;
}

function PreviousAnswer({
  data: prev,
}: DataMessagePartProps<ChatPreviousAnswerData>) {
  return (
    <details className={cx('chat-previous-answer')}>
      <summary>Previous answer</summary>
      <div className={cx('chat-previous-answer-body')}>
        <div className={cx('chat-previous-answer-text')}>{prev.text}</div>
      </div>
    </details>
  );
}

function RetryDivider() {
  return (
    <div className={cx('chat-retry-divider')} role="separator">
      <span>Retried</span>
    </div>
  );
}

// The run, the notices and the other data parts are shown outside the
// messages or not at all.
const Hidden = () => null;

/** The components of the data parts of a message, by name. */
export const messageDataComponents = {
  by_name: {
    inserted: Inserted,
    unread: Unread,
    plan: PlanData,
    summary: Summary,
    'previous-answer': PreviousAnswer,
    retry: RetryDivider,
  },
  Fallback: Hidden,
};
