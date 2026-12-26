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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemoryOrganizeApplyChange,
  ChatMemoryOrganizePreview,
  ChatMemoryOrganizePreviewChange,
} from '../api';
import { describeError } from './describeError';
import { MEMORY_CONTENT_MAX_LENGTH } from './usePersonalMemories';

/** One change that the model suggests, as the user reviews it. */
export interface ReviewChangeEntry {
  change: ChatMemoryOrganizePreviewChange;
  checked: boolean;
  draftContent: string;
  conflicted: boolean;
}

/**
 * Organizing the memories: the model suggests changes, the user picks and
 * edits them, and only the picked ones are applied. A late answer of a
 * suggestion that was cancelled is dropped.
 */
export function useMemoryOrganize(options: {
  onPreview?(signal?: AbortSignal): Promise<ChatMemoryOrganizePreview>;
  onApply?(
    request: ApplyChatMemoryOrganizationRequest,
  ): Promise<ApplyChatMemoryOrganizationResult>;
  onClearError(): void;
}) {
  const { onPreview, onApply, onClearError } = options;
  const [mode, setMode] = useState<
    'list' | 'organizing' | 'review' | 'preview-error'
  >('list');
  const [preview, setPreview] = useState<ChatMemoryOrganizePreview>();
  const [items, setItems] = useState<ReviewChangeEntry[]>([]);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string>();

  const mountedRef = useRef(true);
  const previewAbortRef = useRef<AbortController>();
  const opIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      opIdRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = undefined;
    };
  }, []);

  const cancel = useCallback(() => {
    opIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = undefined;
    setMode('list');
    setPreview(undefined);
    setItems([]);
    setApplyError(undefined);
    setApplying(false);
  }, []);

  const start = useCallback(async () => {
    if (!onPreview) return;
    onClearError();
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const mine = ++opIdRef.current;

    setMode('organizing');
    setPreview(undefined);
    setItems([]);
    setApplyError(undefined);

    try {
      const result = await onPreview(controller.signal);
      if (!mountedRef.current || mine !== opIdRef.current) return;
      previewAbortRef.current = undefined;
      setPreview(result);
      setItems(
        result.changes.map(change => ({
          change,
          checked: true,
          draftContent: change.type === 'delete' ? '' : change.content,
          conflicted: false,
        })),
      );
      setMode('review');
    } catch (cause) {
      if (!mountedRef.current || mine !== opIdRef.current) return;
      previewAbortRef.current = undefined;
      if (
        controller.signal.aborted ||
        (cause instanceof Error && cause.name === 'AbortError')
      ) {
        return;
      }
      setMode('preview-error');
    }
  }, [onClearError, onPreview]);

  const toggleItem = (index: number) => {
    setItems(prev =>
      prev.map((entry, idx) =>
        idx === index ? { ...entry, checked: !entry.checked } : entry,
      ),
    );
  };

  const updateDraft = (index: number, value: string) => {
    setItems(prev =>
      prev.map((entry, idx) =>
        idx === index ? { ...entry, draftContent: value } : entry,
      ),
    );
  };

  const apply = useCallback(async () => {
    if (!onApply || applying) return;
    const submitted = items
      .map((entry, reviewIndex) => ({ entry, reviewIndex }))
      .filter(({ entry }) => entry.checked);
    if (submitted.length === 0) return;

    const changes: ChatMemoryOrganizeApplyChange[] = submitted.map(
      ({ entry }) => {
        const sources = entry.change.sources.map(source => ({
          id: source.id,
          revision: source.revision,
        }));
        if (entry.change.type === 'delete') {
          return { type: 'delete', sources };
        }
        return {
          type: entry.change.type,
          content: entry.draftContent.trim(),
          sources,
        };
      },
    );

    const mine = ++opIdRef.current;
    setApplying(true);
    setApplyError(undefined);
    try {
      const result = await onApply({ changes });
      if (!mountedRef.current || mine !== opIdRef.current) return;
      if (result.status === 'conflict') {
        const conflictedReviewIndices = new Set<number>();
        for (const submittedIndex of result.conflictIndices) {
          const mapped = submitted[submittedIndex];
          if (mapped !== undefined) {
            conflictedReviewIndices.add(mapped.reviewIndex);
          }
        }
        setItems(prev =>
          prev.map((entry, idx) =>
            conflictedReviewIndices.has(idx)
              ? { ...entry, checked: false, conflicted: true }
              : entry,
          ),
        );
        setApplyError(
          result.message ||
            'Some memories changed since preview. Affected items were unchecked so you can apply the remaining changes.',
        );
        return;
      }
      cancel();
    } catch (cause) {
      if (!mountedRef.current || mine !== opIdRef.current) return;
      setApplyError(describeError(cause));
    } finally {
      if (mountedRef.current && mine === opIdRef.current) {
        setApplying(false);
      }
    }
  }, [applying, cancel, onApply, items]);

  const selectedCount = useMemo(
    () => items.filter(entry => entry.checked).length,
    [items],
  );

  const hasInvalidCheckedDraft = useMemo(
    () =>
      items.some(
        entry =>
          entry.checked &&
          entry.change.type !== 'delete' &&
          (!entry.draftContent.trim() ||
            entry.draftContent.length > MEMORY_CONTENT_MAX_LENGTH),
      ),
    [items],
  );

  const canApply = selectedCount > 0 && !hasInvalidCheckedDraft && !applying;

  return {
    mode,
    preview,
    items,
    applying,
    applyError,
    selectedCount,
    canApply,
    start,
    cancel,
    toggleItem,
    updateDraft,
    apply,
  };
}

export type MemoryOrganize = ReturnType<typeof useMemoryOrganize>;
