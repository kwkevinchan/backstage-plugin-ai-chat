---
'@kwkevinchan/backstage-plugin-ai-chat-react': minor
---

Add `AsyncTaskResult`, a progress card for a task the chat handed off. It polls the session status route until the task finishes, and a button brings the task back into the chat. `asyncTaskToolResults` and `asyncTaskToolResultBlueprints` register it for action ids.
