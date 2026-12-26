---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Upgrade built-in `load_tools` to support optional keyword/BM25 search (`query`, `limit`) across tool ids, titles, descriptions, and parameters (returning `matches` without auto-activating), replace Levenshtein typo guesses with BM25 suggestions, enforce `maxLoadedTools` and schema token caps accurately in `load_tools` responses (reporting `overflowTools` and LRU evictions), and format search-only `load_tools` row titles in the UI.
