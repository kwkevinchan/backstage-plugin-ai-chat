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
import type {
  ChatSessionDetail,
  ChatShare,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatTranslationRef, type Translate } from '../translation';
import { formatTime } from './formatTime';
import { ShareRecipientLabel, shareRecipientText } from './ShareRecipientLabel';
import { cx } from './styles';

/** Tells the owner who sees the session live, with a button to stop each share. */
export function LiveShareBanner({
  shares,
  onStop,
}: {
  shares: readonly ChatShare[];
  onStop(shareId: string): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const live = shares.filter(s => s.mode === 'live' && !s.expired);
  if (live.length === 0) return null;
  return (
    <div
      className={cx('share-live-banner')}
      role="status"
      aria-label="Live sharing"
    >
      <span>{t('shareBanner.liveWith')}</span>
      {live.map(share => (
        <span key={share.id} className={cx('share-live-recipient')}>
          <ShareRecipientLabel share={share} />
          <Button
            variant="tertiary"
            size="small"
            onPress={() => onStop(share.id)}
            aria-label={`Stop live sharing with ${shareRecipientText(share)}`}
          >
            Stop
          </Button>
        </span>
      ))}
    </div>
  );
}

function snapshotText(t: Translate, snapshotAt?: string): string {
  return snapshotAt
    ? t('shareBanner.snapshotOf', { time: formatTime(snapshotAt) })
    : t('shareBanner.snapshot');
}

function liveText(t: Translate, expiresAt?: string): string {
  return expiresAt
    ? t('shareBanner.liveUntil', { time: formatTime(expiresAt) })
    : t('shareBanner.live');
}

/** Tells a recipient what they see, with a button to copy it. */
export function SharedConversationBanner({
  shared,
  forking,
  onFork,
}: {
  shared: NonNullable<ChatSessionDetail['shared']>;
  forking: boolean;
  onFork(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  return (
    <div
      className={cx('share-readonly-banner')}
      role="status"
      aria-label="Shared conversation"
    >
      <span>
        {shared.mode === 'snapshot'
          ? snapshotText(t, shared.snapshotAt)
          : liveText(t, shared.expiresAt)}
      </span>
      <Button
        variant="secondary"
        size="small"
        isDisabled={forking}
        onPress={onFork}
      >
        {forking ? 'Copying…' : 'Copy to my sessions'}
      </Button>
    </div>
  );
}
