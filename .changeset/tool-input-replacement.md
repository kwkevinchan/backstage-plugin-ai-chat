---
'@kwkevinchan/ai-chat-harness': minor
---

A tool gateway may return a replacement `input` from `validate`. The loop stores that object on the tool call, including when the call is refused or a hook denies it. Omitting `input` keeps the previous behaviour.
