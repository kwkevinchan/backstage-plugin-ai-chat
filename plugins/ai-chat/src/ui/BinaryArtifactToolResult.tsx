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

import { useCallback, useContext, useState } from 'react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { RiDownloadLine, RiFileTextLine } from '@remixicon/react';
import type { AiChatToolResultProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { useAttachmentUrl } from '../application/useAttachmentUrl';
import { aiChatTranslationRef } from '../translation';
import { AttachmentLoaderContext } from './Attachments';
import { cx } from './styles';

const INLINE_PREVIEW_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

interface BinaryArtifactPayload {
  attachmentId: string;
  name: string;
  mediaType: string;
  size: number;
}

function parseArtifactPayload(
  output: unknown,
): BinaryArtifactPayload | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return undefined;
  }
  const obj = output as Record<string, unknown>;
  if (obj.kind !== 'ai-chat.artifact') return undefined;
  if (
    typeof obj.attachmentId !== 'string' ||
    obj.attachmentId.trim().length === 0
  ) {
    return undefined;
  }
  return {
    attachmentId: obj.attachmentId,
    name:
      typeof obj.name === 'string' && obj.name.trim().length > 0
        ? obj.name.trim()
        : 'artifact',
    mediaType:
      typeof obj.mediaType === 'string' && obj.mediaType.trim().length > 0
        ? obj.mediaType.trim().toLowerCase()
        : 'application/octet-stream',
    size: typeof obj.size === 'number' && obj.size >= 0 ? obj.size : 0,
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ArtifactImagePreview(props: {
  attachmentId: string;
  name: string;
  load: (attachmentId: string) => Promise<Blob>;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { url, failed } = useAttachmentUrl(props.attachmentId, props.load);
  if (failed) {
    return (
      <span className={cx('chat-image-missing')}>
        {t('artifact.previewFailed', { name: props.name })}
      </span>
    );
  }
  if (!url) {
    return (
      <span
        className={cx('chat-image', 'chat-image-loading')}
        aria-label={`Loading ${props.name}`}
        role="img"
      />
    );
  }
  return (
    <img className={cx('chat-a2a-artifact-img')} src={url} alt={props.name} />
  );
}

/**
 * Built-in pinned tool result card rendered for `a2a:artifact`
 * (`kind: 'ai-chat.artifact'`). Loads bytes through the authenticated
 * `AttachmentLoaderContext` (`GET /sessions/:id/attachments/:attachmentId`),
 * renders a safe inline preview for raster images, and provides an explicit
 * authenticated download action for all binary artifacts (including PDFs).
 */
export function BinaryArtifactToolResult(props: AiChatToolResultProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const load = useContext(AttachmentLoaderContext);
  const payload = parseArtifactPayload(props.output);
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState(false);

  const onDownload = useCallback(async () => {
    if (!load || !payload) return;
    setDownloading(true);
    setFailed(false);
    try {
      const blob = await load(payload.attachmentId);
      triggerBlobDownload(blob, payload.name);
    } catch {
      setFailed(true);
    } finally {
      setDownloading(false);
    }
  }, [load, payload]);

  if (!payload) return null;
  const isImage = INLINE_PREVIEW_IMAGE_TYPES.has(payload.mediaType);

  return (
    <section
      className={cx('chat-a2a-card')}
      aria-label={`Artifact: ${payload.name}`}
    >
      <div className={cx('chat-a2a-card-header')}>
        <RiFileTextLine size="1em" aria-hidden="true" />
        <span className={cx('chat-a2a-card-title')}>{payload.name}</span>
        <span className={cx('chat-a2a-card-meta')}>
          {payload.mediaType} · {formatBytes(payload.size)}
        </span>
      </div>
      {isImage && load && (
        <div className={cx('chat-a2a-artifact-preview')}>
          <ArtifactImagePreview
            attachmentId={payload.attachmentId}
            name={payload.name}
            load={load}
          />
        </div>
      )}
      {load && (
        <div className={cx('chat-a2a-card-actions')}>
          <Button
            variant="secondary"
            size="small"
            iconStart={<RiDownloadLine size="1em" />}
            isDisabled={downloading}
            onPress={() => void onDownload()}
          >
            {downloading ? 'Downloading…' : 'Download'}
          </Button>
        </div>
      )}
      {failed && (
        <div className={cx('chat-error')} role="alert">
          {t('artifact.downloadFailed', { name: payload.name })}
        </div>
      )}
    </section>
  );
}
