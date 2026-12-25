---
'@kwkevinchan/ai-chat-harness': minor
---

Add progressive tool loading core APIs to the AI chat harness: optional `Skill.tools` binding, built-in `load_tools` tool, static on-demand tool directory with skill-first compression and 3-level degradation, `ItemLog`-derived LRU tool revelation (`resolveRevealedTools`), cache-stable tool ordering (`preserveToolOrder`), `ModelInput.allToolIds`, `AdvanceRunRequest.toolLoading`, `ModelCallRecord.toolLoading`, and `PromptOverrides` keys (`toolDirectoryUsage`, `toolDirectoryNotice`). Default behavior is unchanged when `toolLoading` is omitted.
