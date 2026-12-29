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

import { ChatDomainError } from './base';

export class ShareNotFound extends ChatDomainError {
  constructor(shareId: string) {
    super('SHARE_NOT_FOUND', `There is no share ${shareId}`, { shareId });
  }
}

/** A share request that cannot be made; `message` says which field. */
export class InvalidShare extends ChatDomainError {
  constructor(message: string) {
    super('INVALID_SHARE', message);
  }
}

export class LiveSharingDisabled extends ChatDomainError {
  constructor() {
    super(
      'LIVE_SHARING_DISABLED',
      'The administrator does not allow shares that keep updating',
    );
  }
}

/** A signed-in share cannot be created; `aiChat.sharing.signedInUsers.enabled` is false. */
export class SignedInSharingDisabled extends ChatDomainError {
  constructor() {
    super(
      'SIGNED_IN_SHARING_DISABLED',
      'The administrator does not allow shares with every signed-in user',
    );
  }
}
