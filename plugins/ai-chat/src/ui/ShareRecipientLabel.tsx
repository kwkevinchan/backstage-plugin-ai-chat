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

import { EntityDisplayName } from '@backstage/plugin-catalog-react';
import type { ChatShare } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { cx } from './styles';

export const ANYONE_SIGNED_IN = 'Anyone signed in with the link';

function isSignedInShare(share: ChatShare): boolean {
  return share.audience === 'signed-in';
}

/**
 * The recipient of a share in the list and in the "Live sharing with" banner:
 * the display name of a named user or group with its ref next to it, or
 * "Anyone signed in with the link".
 */
export function ShareRecipientLabel(props: { share: ChatShare }) {
  const { share } = props;
  if (isSignedInShare(share) || !share.subjectRef) {
    return <span className={cx('share-recipient')}>{ANYONE_SIGNED_IN}</span>;
  }
  return (
    <span className={cx('share-recipient')}>
      <EntityDisplayName entityRef={share.subjectRef} hideIcon />
      <span className={cx('share-recipient-ref')}>{share.subjectRef}</span>
    </span>
  );
}

/** A name of a share for an accessible label. */
export function shareRecipientText(share: ChatShare): string {
  return isSignedInShare(share) || !share.subjectRef
    ? ANYONE_SIGNED_IN
    : share.subjectRef;
}
