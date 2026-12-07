---
'@kwkevinchan/ai-chat-harness': patch
---

Sort the tools sent to the model by name.

The list of tools on each model request is now always in the same order, by tool id, no matter the order they arrived from the tool sources. That keeps a prefix cache valid when tools come from more than one source and their registration order changes.
