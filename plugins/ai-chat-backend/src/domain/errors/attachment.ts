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

/** The `Content-Type` of an upload is not one of the image types the chat takes (IN-02). */
export class UnsupportedAttachmentType extends ChatDomainError {
  constructor(mediaType: string) {
    super(
      'UNSUPPORTED_ATTACHMENT_TYPE',
      `The type ${
        mediaType || '(none)'
      } is not supported. Use PNG, JPEG, WebP or GIF.`,
      { mediaType: mediaType || '(none)' },
    );
  }
}

/** The upload is larger than `maxBytes` (IN-02). */
export class AttachmentTooLarge extends ChatDomainError {
  constructor(maxBytes: number) {
    super('ATTACHMENT_TOO_LARGE', `An image may be at most ${maxBytes} bytes`, {
      maxBytes,
    });
  }
}

/** The upload is empty, its header does not match its type, or its name is not usable (IN-02). */
export class InvalidAttachment extends ChatDomainError {
  constructor(reason: string) {
    super('INVALID_ATTACHMENT', reason);
  }
}

/** The session has as many images in no message as it may (IN-04). */
export class TooManyPendingAttachments extends ChatDomainError {
  constructor(sessionId: string, max: number) {
    super(
      'TOO_MANY_PENDING_ATTACHMENTS',
      `Session ${sessionId} has ${max} images that are in no message yet`,
      { sessionId, max },
    );
  }
}

/** There is no attachment with this id in the session. The caller asked for the image itself. */
export class AttachmentNotFound extends ChatDomainError {
  constructor(attachmentId: string) {
    super('ATTACHMENT_NOT_FOUND', `There is no attachment ${attachmentId}`);
  }
}

/** The attachment is already used by a message or held by a queued message and cannot be deleted. */
export class AttachmentInUse extends ChatDomainError {
  constructor(attachmentId: string) {
    super(
      'ATTACHMENT_IN_USE',
      `Attachment ${attachmentId} is already in use and cannot be deleted`,
    );
  }
}

/**
 * A message names an attachment that is not in its session. The answer is a
 * 400 named `AttachmentNotFound`: the request is wrong, not the path.
 */
export class UnknownAttachment extends ChatDomainError {
  constructor(attachmentId: string) {
    super(
      'UNKNOWN_ATTACHMENT',
      `The message names the attachment ${attachmentId}, which is not in this session`,
    );
  }
}

/** A message has more images than `maxPerMessage` (IN-01). */
export class TooManyAttachments extends ChatDomainError {
  constructor(max: number) {
    super('TOO_MANY_ATTACHMENTS', `A message may have at most ${max} images`, {
      max,
    });
  }
}

/** The message has images, and the model cannot read images (IN-05). */
export class ImagesNotSupported extends ChatDomainError {
  constructor() {
    super('IMAGES_NOT_SUPPORTED', 'The model cannot read images');
  }
}

/** The images of the messages of the run, with this one, are over `maxBytesPerInput` (IN-06). */
export class TooManyImageBytes extends ChatDomainError {
  constructor(runId: string, max: number) {
    super(
      'TOO_MANY_IMAGE_BYTES',
      `The messages of run ${runId} may have ${max} bytes of images in all`,
      { runId, max },
    );
  }
}
