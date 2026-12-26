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

import { useCallback, useMemo, useState, type FormEvent } from 'react';
import type {
  ChatMemory,
  ChatMemoryKind,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import { MEMORY_CONTENT_MAX_LENGTH } from './usePersonalMemories';

type KindFilter = 'all' | 'pinned' | ChatMemoryKind;

/**
 * The list of the memories as the user works on it: the filter, the memory
 * that is being written and the one that is being edited.
 */
export function useMemoryList(options: {
  items: readonly ChatMemory[];
  onCreate(request: CreateChatMemoryRequest): Promise<ChatMemory | undefined>;
  onUpdate(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory | undefined>;
  onDelete(id: string): Promise<boolean>;
  onClearError(): void;
}) {
  const { items, onCreate, onUpdate, onDelete, onClearError } = options;
  const [filterKind, setFilterKind] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');

  const [draftContent, setDraftContent] = useState('');
  const [draftKind, setDraftKindState] = useState<ChatMemoryKind>('long_term');
  const [draftPinned, setDraftPinned] = useState(false);
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string>();
  const [editContent, setEditContent] = useState('');
  const [editKind, setEditKindState] = useState<ChatMemoryKind>('long_term');
  const [editPinned, setEditPinned] = useState(false);
  const [busyId, setBusyId] = useState<string>();

  const setDraftKind = useCallback((kind: ChatMemoryKind) => {
    setDraftKindState(kind);
    if (kind !== 'long_term') {
      setDraftPinned(false);
    }
  }, []);

  const setEditKind = useCallback((kind: ChatMemoryKind) => {
    setEditKindState(kind);
    if (kind !== 'long_term') {
      setEditPinned(false);
    }
  }, []);

  const counts = useMemo(() => {
    let pinned = 0;
    let longTerm = 0;
    let shortTerm = 0;
    for (const item of items) {
      if (item.kind === 'long_term') {
        longTerm += 1;
        if (item.pinned) pinned += 1;
      } else {
        shortTerm += 1;
      }
    }
    return {
      all: items.length,
      pinned,
      long_term: longTerm,
      short_term: shortTerm,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter(item => {
      if (filterKind === 'pinned') {
        if (!(item.kind === 'long_term' && item.pinned)) return false;
      } else if (filterKind !== 'all' && item.kind !== filterKind) {
        return false;
      }
      if (query && !item.content.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [filterKind, items, search]);

  const trimmedDraft = draftContent.trim();
  const draftTooLong = draftContent.length > MEMORY_CONTENT_MAX_LENGTH;
  const canCreate = Boolean(trimmedDraft) && !draftTooLong && !creating;

  const submitDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    try {
      const created = await onCreate({
        content: trimmedDraft,
        kind: draftKind,
        ...(draftKind === 'long_term' && draftPinned ? { pinned: true } : {}),
      });
      if (created) {
        setDraftContent('');
        setDraftKindState('long_term');
        setDraftPinned(false);
      }
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (item: ChatMemory) => {
    onClearError();
    setEditingId(item.id);
    setEditContent(item.content);
    setEditKindState(item.kind);
    setEditPinned(item.kind === 'long_term' && item.pinned === true);
  };

  const cancelEdit = useCallback(() => {
    setEditingId(undefined);
  }, []);

  const saveEdit = async (event: FormEvent, item: ChatMemory) => {
    event.preventDefault();
    const trimmed = editContent.trim();
    if (!trimmed || editContent.length > MEMORY_CONTENT_MAX_LENGTH) return;
    setBusyId(item.id);
    try {
      const nextPinned = editKind === 'long_term' ? editPinned : false;
      const pinnedChanged =
        editKind === 'long_term' && nextPinned !== Boolean(item.pinned);
      const updated = await onUpdate(item.id, {
        content: trimmed,
        kind: editKind,
        ...(pinnedChanged ? { pinned: nextPinned } : {}),
      });
      if (updated) {
        setEditingId(undefined);
      }
    } finally {
      setBusyId(undefined);
    }
  };

  const promote = async (item: ChatMemory) => {
    setBusyId(item.id);
    try {
      await onUpdate(item.id, { kind: 'long_term' });
    } finally {
      setBusyId(undefined);
    }
  };

  const togglePin = async (item: ChatMemory) => {
    if (item.kind !== 'long_term') return;
    setBusyId(item.id);
    try {
      await onUpdate(item.id, { pinned: !item.pinned });
    } finally {
      setBusyId(undefined);
    }
  };

  const remove = async (item: ChatMemory) => {
    setBusyId(item.id);
    try {
      const removed = await onDelete(item.id);
      if (removed && editingId === item.id) {
        setEditingId(undefined);
      }
    } finally {
      setBusyId(undefined);
    }
  };

  return {
    filterKind,
    setFilterKind,
    search,
    setSearch,
    counts,
    filteredItems,
    draftContent,
    setDraftContent,
    draftKind,
    setDraftKind,
    draftPinned,
    setDraftPinned,
    draftTooLong,
    creating,
    canCreate,
    submitDraft,
    editingId,
    editContent,
    setEditContent,
    editKind,
    setEditKind,
    editPinned,
    setEditPinned,
    busyId,
    startEdit,
    cancelEdit,
    saveEdit,
    promote,
    togglePin,
    remove,
  };
}

export type MemoryList = ReturnType<typeof useMemoryList>;
