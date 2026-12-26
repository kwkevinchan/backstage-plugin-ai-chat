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

import { useMemo } from 'react';
import {
  AuiIf,
  MessagePrimitive,
  useAuiState,
  type TextMessagePartProps,
} from '@assistant-ui/react';
import { rawTextOfParts } from '../domain/messageText';
import { messageAttachmentComponents } from './Attachments';
import { MessageActions } from './MessageActions';
import {
  messageDataComponents,
  useMessageReferences,
} from './MessageDataParts';
import { MessageReferences } from './SendContents';
import { cx } from './styles';

function UserText({ text }: TextMessagePartProps) {
  if (!text) return null;
  return <div className={cx('chat-message', 'chat-message-user')}>{text}</div>;
}

const components = { Text: UserText, data: messageDataComponents };

/** A message of the user with its references and images, or the divider of a retry. */
export function UserMessage() {
  const seq = useAuiState(
    s => s.message.metadata?.custom?.seq as number | undefined,
  );
  const references = useMessageReferences();
  const parts = useAuiState(s => s.message.parts);
  const isRetry = useMemo(
    () => parts.some(part => part.type === 'data' && part.name === 'retry'),
    [parts],
  );
  const hasUnread = useMemo(
    () => parts.some(part => part.type === 'data' && part.name === 'unread'),
    [parts],
  );
  const rawText = useMemo(
    () =>
      rawTextOfParts(parts as ReadonlyArray<{ type: string; text?: string }>),
    [parts],
  );
  if (isRetry) {
    return (
      <MessagePrimitive.Root style={{ display: 'contents' }}>
        <MessagePrimitive.Parts components={components} />
      </MessagePrimitive.Root>
    );
  }
  return (
    <MessagePrimitive.Root style={{ display: 'contents' }}>
      <MessageReferences references={references} />
      <AuiIf condition={s => (s.message.attachments?.length ?? 0) > 0}>
        <ul className={cx('chat-images', 'chat-message-images')}>
          <MessagePrimitive.Attachments
            components={messageAttachmentComponents}
          />
        </ul>
      </AuiIf>
      <MessagePrimitive.Parts components={components} />
      <MessageActions
        text={rawText}
        seq={hasUnread ? undefined : seq}
        align="end"
      />
    </MessagePrimitive.Root>
  );
}
