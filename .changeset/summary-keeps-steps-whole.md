---
'@kwkevinchan/ai-chat-harness': patch
---

A summary no longer covers a tool call without its result. When a message was inserted while a call ran, the message has a smaller `seq` than the result but comes after it in the model input; the part that stays now starts at the step of that call, so the result is neither lost nor reported as "did not run".
